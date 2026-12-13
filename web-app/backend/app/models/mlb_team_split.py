from sqlalchemy import Column, Integer, Float, String, Index
from app.database import Base


class MlbTeamSplit(Base):
    """Per-team MLB hitting & pitching split stats for multi-team seasons."""

    __tablename__ = "mlb_team_splits"

    id = Column(Integer, primary_key=True, autoincrement=True)
    mlbam_id = Column(Integer, nullable=False, index=True)
    season = Column(Integer, nullable=False)
    stat_type = Column(String(16), nullable=False)  # 'hitting' | 'pitching'
    split_order = Column(Integer, nullable=False, default=0)
    team = Column(String(16), nullable=False)

    g = Column(Integer, nullable=True)
    gs = Column(Integer, nullable=True)
    pa = Column(Integer, nullable=True)
    ip = Column(Float, nullable=True)

    avg = Column(Float, nullable=True)
    obp = Column(Float, nullable=True)
    slg = Column(Float, nullable=True)
    ops = Column(Float, nullable=True)
    hr = Column(Integer, nullable=True)
    r = Column(Integer, nullable=True)
    rbi = Column(Integer, nullable=True)
    sb = Column(Integer, nullable=True)
    woba = Column(Float, nullable=True)
    wrc_plus = Column(Float, nullable=True)
    bb_pct = Column(Float, nullable=True)
    k_pct = Column(Float, nullable=True)

    era = Column(Float, nullable=True)
    fip = Column(Float, nullable=True)
    hr_9 = Column(Float, nullable=True)
    war = Column(Float, nullable=True)

    __table_args__ = (
        Index("ix_mlb_team_splits_player_type_season", "mlbam_id", "stat_type", "season"),
    )

    def to_dict(self) -> dict:
        return {
            "season": self.season,
            "team": self.team,
            "split_order": self.split_order,
            "g": self.g,
            "gs": self.gs,
            "pa": self.pa,
            "ip": self.ip,
            "avg": self.avg,
            "obp": self.obp,
            "slg": self.slg,
            "ops": self.ops,
            "hr": self.hr,
            "r": self.r,
            "rbi": self.rbi,
            "sb": self.sb,
            "woba": self.woba,
            "wrc_plus": self.wrc_plus,
            "bb_pct": self.bb_pct,
            "k_pct": self.k_pct,
            "era": self.era,
            "fip": self.fip,
            "hr_9": self.hr_9,
            "war": self.war,
        }
