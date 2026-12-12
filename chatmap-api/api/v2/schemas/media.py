from datetime import datetime

from pydantic import BaseModel, ConfigDict, computed_field

from settings import API_URL


class MediaResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    content_type: str
    size: int
    captured_at: datetime | None

    @computed_field
    @property
    def url(self) -> str:
        return f"{API_URL}/v2/media/{self.id}"


class PointMediaResponse(MediaResponse):
    point_id: str


class MapMediaResponse(BaseModel):
    media: list[PointMediaResponse]
