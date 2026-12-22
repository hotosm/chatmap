import logging
import uuid
from db import Base, session_scope
from results.error import StoreUnavailable
from sqlalchemy import (
    Column, String, ForeignKey, select, UniqueConstraint
)
from sqlalchemy.exc import SQLAlchemyError

logger = logging.getLogger(__name__)


class BotConfiguration(Base):
    __tablename__ = "bot_configuration"
    id = Column(String, primary_key=True, index=True, default=lambda: str(uuid.uuid4()))
    map_id = Column(String, ForeignKey("maps.id", ondelete="CASCADE"), nullable=False)
    keyword = Column(String, nullable=True)

    __table_args__ = (
        UniqueConstraint("map_id", name="uq_bot_configuration_map_id"),
    )


class BotConfigurationStore:
    @classmethod
    async def get_configuration_for(cls, map_id: str) -> BotConfiguration:
        with session_scope() as db:
            try:
                # Scoped to the live map: it is the one receiving the device's
                # messages and the one points and survey answers are tied to.
                # An owner can keep older, non-live maps with their own config.
                query = select(BotConfiguration).where(BotConfiguration.map_id == map_id)
                bot_configuration = db.execute(query).scalar_one_or_none()

                if bot_configuration is None:
                    raise StoreUnavailable

                return bot_configuration
            except SQLAlchemyError as error:
                logger.error(f"Fetch bot configuration for map '{map_id}' failed with: '{error}'")
                raise StoreUnavailable
