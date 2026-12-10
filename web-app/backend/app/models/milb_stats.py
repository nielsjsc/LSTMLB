"""DB models for Minor League (MiLB) performance statistics (Pure mlbam_id).

Two tables — one for hitters, one for pitchers — populated from MLB Stats API
MiLB season stats across AAA, AA, A+, A, CPX, and DSL with full counting and
rate statistics, natively keyed by integer ``mlbam_id``.
"""

from sqlalchemy import Column, Integer, Float, String, Index
from app.database import Base


class MiLBHittingStats(Base):
    __tablename__ = "milb_hitting_stats"

    id = Column(Integer, primary_key=True, autoincrement=True)
    mlbam_id = Column(Integer, index=True, nullable=False)
    season = Column(Integer, nullable=False)
    name = Column(String, nullable=False)
    team = Column(String)
    level = Column(String)       # DSL, CPX, A, A+, AA, AAA
    age = Column(Integer)
    g = Column(Integer)
    ab = Column(Integer)
    pa = Column(Integer)
    h = Column(Integer)
    hr = Column(Integer)
    r = Column(Integer)
    rbi = Column(Integer)
    sb = Column(Integer)
    cs = Column(Integer)
    bb_pct = Column(Float)       # BB% (0-1)
    k_pct = Column(Float)        # K% (0-1)
    bb_k = Column(Float)         # BB/K
    avg = Column(Float)
    obp = Column(Float)
    slg = Column(Float)
    ops = Column(Float)
    iso = Column(Float)
    spd = Column(Float)
    babip = Column(Float)
    wsb = Column(Float)          # wSB
    wrc = Column(Float)          # wRC
    wraa = Column(Float)         # wRAA
    woba = Column(Float)         # wOBA
    wrc_plus = Column(Float)     # wRC+

    __table_args__ = (
        Index("ix_milb_hitting_mlbam_season", "mlbam_id", "season"),
    )


class MiLBPitchingStats(Base):
    __tablename__ = "milb_pitching_stats"

    id = Column(Integer, primary_key=True, autoincrement=True)
    mlbam_id = Column(Integer, index=True, nullable=False)
    season = Column(Integer, nullable=False)
    name = Column(String, nullable=False)
    team = Column(String)
    level = Column(String)
    age = Column(Integer)
    w = Column(Integer)
    l = Column(Integer)
    g = Column(Integer)
    gs = Column(Integer)
    sv = Column(Integer)
    ip = Column(Float)
    k_9 = Column(Float)         # K/9
    bb_9 = Column(Float)        # BB/9
    k_bb = Column(Float)        # K/BB
    hr_9 = Column(Float)        # HR/9
    k_pct = Column(Float)       # K% (0-1)
    bb_pct = Column(Float)      # BB% (0-1)
    k_bb_pct = Column(Float)    # K-BB% (0-1)
    avg = Column(Float)
    whip = Column(Float)
    babip = Column(Float)
    lob_pct = Column(Float)     # LOB% (0-1)
    era = Column(Float)
    fip = Column(Float)
    e_f = Column(Float)         # ERA-FIP (E-F)
    xfip = Column(Float)

    __table_args__ = (
        Index("ix_milb_pitching_mlbam_season", "mlbam_id", "season"),
    )
