"""
Async Pipeline DAG Runner with Live SSE Log Streaming & Valuation Diffs
=======================================================================
"""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import subprocess
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, AsyncGenerator, Dict, List, Optional

import pandas as pd

from .registry import (
    DATA_DIR,
    PROJECT_ROOT,
    TASK_MAP,
    TaskSpec,
    build_task_command,
    resolve_execution_order,
)

RUN_HISTORY_FILE = DATA_DIR / "logs" / "ops_runs.jsonl"
DB_PATH = PROJECT_ROOT / "web-app" / "backend" / "longball_local.db"


def _snapshot_valuations() -> Dict[int, Dict[str, Any]]:
    """Capture current ROS trade values & next-year WAR from local SQLite DB."""
    if not DB_PATH.exists():
        return {}
    try:
        con = sqlite3.connect(str(DB_PATH))
        cur_year = datetime.now().year
        next_year = cur_year + 1
        df_cur = pd.read_sql_query(
            """
            SELECT mlbam_id, fg_id, name, team, position, years_control, trade_value
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND mlbam_id IS NOT NULL
            """,
            con,
            params=(cur_year,),
        )
        df_next = pd.read_sql_query(
            """
            SELECT mlbam_id, war_bat, war_pit
            FROM players
            WHERE projection_type = 'ros' AND year = ? AND mlbam_id IS NOT NULL
            """,
            con,
            params=(next_year,),
        )
        con.close()
        if df_cur.empty:
            return {}
        m = df_cur.merge(df_next, on="mlbam_id", how="left")
        out: Dict[int, Dict[str, Any]] = {}
        for _, r in m.iterrows():
            mid = int(r["mlbam_id"])
            wb = float(r["war_bat"]) if pd.notna(r.get("war_bat")) else 0.0
            wp = float(r["war_pit"]) if pd.notna(r.get("war_pit")) else 0.0
            out[mid] = {
                "mlbam_id": mid,
                "fg_id": int(r["fg_id"]) if pd.notna(r.get("fg_id")) else None,
                "name": str(r["name"]),
                "team": str(r["team"] or ""),
                "position": str(r["position"] or ""),
                "years_control": int(r["years_control"]) if pd.notna(r.get("years_control")) else None,
                "trade_value": float(r["trade_value"]) if pd.notna(r.get("trade_value")) else 0.0,
                "war_next": round(wb + wp, 2),
            }
        return out
    except Exception:
        return {}


def _compute_valuation_diff(
    before: Dict[int, Dict[str, Any]],
    after: Dict[int, Dict[str, Any]],
) -> Dict[str, Any]:
    """Compare pre-run and post-run valuation snapshots."""
    if not before or not after:
        return {"available": False, "movers": [], "added": 0, "removed": 0, "total_after": len(after)}

    movers: List[Dict[str, Any]] = []
    for mid, a in after.items():
        b = before.get(mid)
        if not b:
            continue
        tv_delta = a["trade_value"] - b["trade_value"]
        war_delta = round(a["war_next"] - b["war_next"], 2)
        if abs(tv_delta) >= 500_000 or abs(war_delta) >= 0.15:
            movers.append({
                "mlbam_id": mid,
                "name": a["name"],
                "team": a["team"],
                "position": a["position"],
                "tv_before": round(b["trade_value"] / 1e6, 2),
                "tv_after": round(a["trade_value"] / 1e6, 2),
                "tv_delta": round(tv_delta / 1e6, 2),
                "war_before": b["war_next"],
                "war_after": a["war_next"],
                "war_delta": war_delta,
            })

    movers.sort(key=lambda x: abs(x["tv_delta"]), reverse=True)
    added = len(set(after.keys()) - set(before.keys()))
    removed = len(set(before.keys()) - set(after.keys()))
    return {
        "available": True,
        "changed_count": len(movers),
        "top_gainers": [m for m in sorted(movers, key=lambda x: x["tv_delta"], reverse=True) if m["tv_delta"] > 0][:12],
        "top_losers": [m for m in sorted(movers, key=lambda x: x["tv_delta"]) if m["tv_delta"] < 0][:12],
        "added": added,
        "removed": removed,
        "total_after": len(after),
    }


def _kill_process_tree(proc: asyncio.subprocess.Process) -> None:
    """Reliably kill a subprocess tree on Windows or POSIX."""
    if proc.returncode is not None:
        return
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/T", "/F", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
            )
        else:
            proc.terminate()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass


class PipelineRun:
    def __init__(self, run_id: str, tasks: List[TaskSpec], params: Dict[str, Any], label: str = "Custom Run"):
        self.run_id = run_id
        self.label = label
        self.tasks = tasks
        self.params = params
        self.status = "running"  # running | success | failed | cancelled
        self.started_at = datetime.now().isoformat(timespec="seconds")
        self.finished_at: Optional[str] = None
        self.elapsed_seconds: float = 0.0
        self.task_states: Dict[str, Dict[str, Any]] = {
            t.id: {
                "id": t.id,
                "label": t.label,
                "stage": t.stage,
                "status": "queued",
                "elapsed": 0.0,
                "exit_code": None,
            }
            for t in tasks
        }
        self.logs: List[Dict[str, Any]] = []
        self.diff: Optional[Dict[str, Any]] = None
        self.cancelled = False
        self._active_procs: List[asyncio.subprocess.Process] = []
        self._subscribers: List[asyncio.Queue] = []

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue()
        self._subscribers.append(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        if q in self._subscribers:
            self._subscribers.remove(q)

    def emit(self, event_type: str, payload: Dict[str, Any]) -> None:
        msg = {"type": event_type, "data": payload}
        for q in list(self._subscribers):
            q.put_nowait(msg)

    def log(self, task_id: str, line: str, level: str = "INFO") -> None:
        entry = {
            "ts": datetime.now().strftime("%H:%M:%S"),
            "task_id": task_id,
            "level": level,
            "message": line,
        }
        self.logs.append(entry)
        if len(self.logs) > 4000:
            self.logs = self.logs[-3000:]
        self.emit("log", entry)

    def to_summary(self) -> Dict[str, Any]:
        return {
            "run_id": self.run_id,
            "label": self.label,
            "status": self.status,
            "started_at": self.started_at,
            "finished_at": self.finished_at,
            "elapsed_seconds": round(self.elapsed_seconds, 1),
            "params": self.params,
            "tasks": list(self.task_states.values()),
            "diff": self.diff,
        }


class PipelineRunner:
    def __init__(self) -> None:
        self.runs: Dict[str, PipelineRun] = {}
        self.active_run_id: Optional[str] = None

    def get_active_run(self) -> Optional[PipelineRun]:
        if self.active_run_id and self.active_run_id in self.runs:
            r = self.runs[self.active_run_id]
            if r.status == "running":
                return r
        return None

    async def start_run(self, task_ids: List[str], params: Dict[str, Any], label: str = "Custom Run") -> PipelineRun:
        if self.get_active_run() is not None:
            raise RuntimeError("A pipeline run is already in progress. Cancel or wait for it to finish.")
        ordered = resolve_execution_order(task_ids)
        run_id = uuid.uuid4().hex[:10]
        run = PipelineRun(run_id=run_id, tasks=ordered, params=params, label=label)
        self.runs[run_id] = run
        self.active_run_id = run_id
        asyncio.create_task(self._execute(run))
        return run

    def cancel_run(self, run_id: str) -> bool:
        run = self.runs.get(run_id)
        if not run or run.status != "running":
            return False
        run.cancelled = True
        run.log("system", "Cancellation requested by user — stopping active processes...", "WARN")
        for proc in list(run._active_procs):
            _kill_process_tree(proc)
        return True

    async def _run_single_task(self, run: PipelineRun, spec: TaskSpec) -> bool:
        if run.cancelled:
            run.task_states[spec.id]["status"] = "cancelled"
            run.emit("task_state", run.task_states[spec.id])
            return False

        t0 = time.perf_counter()
        run.task_states[spec.id]["status"] = "running"
        run.emit("task_state", run.task_states[spec.id])
        run.log(spec.id, f"▶ Starting {spec.label} ...", "INFO")

        argv, cwd, extra_env = build_task_command(spec.id, run.params)
        env = os.environ.copy()
        env.update(extra_env)

        try:
            proc = await asyncio.create_subprocess_exec(
                *argv,
                cwd=str(cwd),
                env=env,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )
            run._active_procs.append(proc)

            assert proc.stdout is not None
            while True:
                raw = await proc.stdout.readline()
                if not raw:
                    break
                text = raw.decode("utf-8", errors="replace").rstrip("\r\n")
                if not text:
                    continue
                low = text.lower()
                lvl = "ERROR" if ("error" in low or "traceback" in low or "✗" in text or "failed:" in low) else (
                    "WARN" if ("warn" in low or "⚠" in text) else "INFO"
                )
                run.log(spec.id, text, lvl)

            rc = await proc.wait()
            if proc in run._active_procs:
                run._active_procs.remove(proc)

            elapsed = time.perf_counter() - t0
            run.task_states[spec.id]["elapsed"] = round(elapsed, 1)
            run.task_states[spec.id]["exit_code"] = rc

            if run.cancelled:
                run.task_states[spec.id]["status"] = "cancelled"
                run.emit("task_state", run.task_states[spec.id])
                return False

            ok = rc == 0
            run.task_states[spec.id]["status"] = "success" if ok else "failed"
            run.emit("task_state", run.task_states[spec.id])
            run.log(
                spec.id,
                f"{'✓ Completed' if ok else '✗ Failed'} {spec.label} in {elapsed:.1f}s (exit {rc})",
                "INFO" if ok else "ERROR",
            )
            return ok
        except Exception as exc:
            elapsed = time.perf_counter() - t0
            run.task_states[spec.id]["elapsed"] = round(elapsed, 1)
            run.task_states[spec.id]["status"] = "failed"
            run.emit("task_state", run.task_states[spec.id])
            run.log(spec.id, f"✗ Exception launching {spec.label}: {exc}", "ERROR")
            return False

    async def _execute(self, run: PipelineRun) -> None:
        t_start = time.perf_counter()
        touches_values = any(t.touches_values for t in run.tasks)
        before_snap = _snapshot_valuations() if touches_values else {}

        parallel_scrape = bool(run.params.get("parallel_scrape", True))
        fail_fast = bool(run.params.get("fail_fast", True))

        # Group by stage_order
        stage_orders = sorted({t.stage_order for t in run.tasks})
        overall_ok = True

        for order in stage_orders:
            if run.cancelled:
                overall_ok = False
                break

            stage_tasks = [t for t in run.tasks if t.stage_order == order]
            if order == 1 and parallel_scrape and len(stage_tasks) > 1:
                par_tasks = [t for t in stage_tasks if t.parallel_safe]
                seq_tasks = [t for t in stage_tasks if not t.parallel_safe]
                if par_tasks:
                    results = await asyncio.gather(*(self._run_single_task(run, t) for t in par_tasks))
                    if not all(results):
                        overall_ok = False
                        if fail_fast:
                            break
                for t in seq_tasks:
                    ok = await self._run_single_task(run, t)
                    if not ok:
                        overall_ok = False
                        if fail_fast:
                            break
            else:
                for t in stage_tasks:
                    ok = await self._run_single_task(run, t)
                    if not ok:
                        overall_ok = False
                        if fail_fast:
                            break
            if not overall_ok and fail_fast:
                break

        # Mark remaining queued tasks as skipped/cancelled
        for st in run.task_states.values():
            if st["status"] == "queued":
                st["status"] = "cancelled" if run.cancelled else "skipped"
                run.emit("task_state", st)

        if touches_values and not run.cancelled:
            after_snap = _snapshot_valuations()
            run.diff = _compute_valuation_diff(before_snap, after_snap)
            run.emit("run_diff", run.diff)

        run.elapsed_seconds = time.perf_counter() - t_start
        run.finished_at = datetime.now().isoformat(timespec="seconds")
        run.status = "cancelled" if run.cancelled else ("success" if overall_ok else "failed")
        run.emit("run_complete", run.to_summary())
        self._persist_history(run)
        if self.active_run_id == run.run_id:
            self.active_run_id = None

    def _persist_history(self, run: PipelineRun) -> None:
        try:
            RUN_HISTORY_FILE.parent.mkdir(parents=True, exist_ok=True)
            with open(RUN_HISTORY_FILE, "a", encoding="utf-8") as f:
                f.write(json.dumps(run.to_summary()) + "\n")
        except Exception:
            pass

    def list_history(self, limit: int = 25) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        if RUN_HISTORY_FILE.exists():
            try:
                lines = RUN_HISTORY_FILE.read_text(encoding="utf-8").splitlines()
                for ln in reversed(lines[-limit:]):
                    if ln.strip():
                        items.append(json.loads(ln))
            except Exception:
                pass
        # Prepend active run if running
        active = self.get_active_run()
        if active:
            items = [active.to_summary()] + [x for x in items if x.get("run_id") != active.run_id]
        return items[:limit]

    async def stream_events(self, run_id: str) -> AsyncGenerator[str, None]:
        run = self.runs.get(run_id)
        if not run:
            yield f"data: {json.dumps({'type': 'error', 'data': {'message': 'Run not found'}})}\n\n"
            return

        # Replay snapshot state + existing logs first
        yield f"data: {json.dumps({'type': 'snapshot', 'data': run.to_summary()})}\n\n"
        for entry in list(run.logs):
            yield f"data: {json.dumps({'type': 'log', 'data': entry})}\n\n"

        if run.status != "running":
            yield f"data: {json.dumps({'type': 'run_complete', 'data': run.to_summary()})}\n\n"
            return

        q = run.subscribe()
        try:
            while True:
                try:
                    msg = await asyncio.wait_for(q.get(), timeout=15.0)
                    yield f"data: {json.dumps(msg)}\n\n"
                    if msg.get("type") == "run_complete":
                        break
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            run.unsubscribe(q)


runner = PipelineRunner()
