"""Persistent date -> trade_id overrides for the Homepage Featured Past Trade."""

from sqlalchemy import Column, Integer, String

from app.database import Base


class FeaturedTradeOverride(Base):
    __tablename__ = "featured_trade_overrides"

    trade_date = Column(String(10), primary_key=True, index=True)  # YYYY-MM-DD (America/Los_Angeles)
    trade_id = Column(Integer, nullable=False, index=True)
    note = Column(String(255), nullable=True)
    updated_at = Column(String(32), nullable=True)
