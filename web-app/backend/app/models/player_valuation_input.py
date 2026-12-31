from sqlalchemy import Column, Integer, Text
from app.database import Base


class PlayerValuationInput(Base):
    """Exact per-player Monte Carlo + WAR input snapshot for bit-for-bit single-player revaluation."""

    __tablename__ = "player_valuation_inputs"

    mlbam_id = Column(Integer, primary_key=True, index=True)
    payload_json = Column(Text, nullable=False)
