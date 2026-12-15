from typing import Literal

from pydantic import BaseModel

from store.bot_setup.model import AppBot
from store.contributors.store import ContributedMap
from store.maps.store import OwnedMap


class MapResponse(BaseModel):
    map_id: str
    map_name: str | None
    role: Literal["owner", "contributor"]
    nickname: str | None
    bot: AppBot | None = None

    @classmethod
    def from_contributed_map(cls, contributed_map: ContributedMap) -> "MapResponse":
        return cls(
            map_id=contributed_map.map_id,
            map_name=contributed_map.map_name,
            role="contributor",
            nickname=contributed_map.nickname,
        )

    @classmethod
    def from_owned_map(cls, owned_map: OwnedMap) -> "MapResponse":
        return cls(
            map_id=owned_map.map_id,
            map_name=owned_map.map_name,
            role="owner",
            nickname=None,
        )


class MapsResponse(BaseModel):
    maps: list[MapResponse]
