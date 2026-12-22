from datetime import timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Form, Response, UploadFile
from fastapi.responses import StreamingResponse
from pydantic import AwareDatetime
from starlette.background import BackgroundTask

from api.v2.credentials import RequestCredentials, require_credential
from api.v2.errors import ApiError, call_store
from api.v2.schemas.media import MapMediaResponse, MediaResponse, PointMediaResponse
from store.contributors.authorization import Owner
from store.contributors.model import Contributor
from store.media.model import Media
from store.media.store import MediaStore

router = APIRouter()


def _media_fields(media: Media) -> dict:
    return dict(
        id=media.id,
        content_type=media.content_type,
        size=media.size,
        captured_at=media.captured_at.replace(tzinfo=timezone.utc) if media.captured_at else None,
    )


async def media_uploader(point_id: str, credentials: RequestCredentials) -> Owner | Contributor:
    return await call_store(MediaStore.uploader_of(point_id, credentials))


MediaUploader = Annotated[Owner | Contributor, Depends(media_uploader)]


@router.post("/points/{point_id}/media", status_code=201, dependencies=[Depends(require_credential)])
async def add_media(
        point_id: str,
        file: UploadFile,
        captured_at: Annotated[AwareDatetime, Form()],
        uploader: MediaUploader,
        response: Response,
) -> MediaResponse:
    filename = file.filename or ""
    data = await file.read()

    attachment = await call_store(MediaStore.add_media(point_id, uploader, filename, data, captured_at))
    response.status_code = 201 if attachment.created else 200

    return MediaResponse(**_media_fields(attachment.media))


@router.get("/maps/{map_id}/media")
async def list_map_media(
        map_id: str,
        credentials: RequestCredentials,
) -> MapMediaResponse:
    media = await call_store(MediaStore.media_of_map(map_id, credentials))

    return MapMediaResponse(
        media=[PointMediaResponse(point_id=item.point_id, **_media_fields(item)) for item in media],
    )


@router.get("/media/{media_id}", response_class=StreamingResponse)
async def read_media(
        media_id: str,
        credentials: RequestCredentials,
):
    result = await call_store(MediaStore.read_media(media_id, credentials))

    if result is None:
        raise ApiError(status_code=404, code="media_not_found", detail="Media not found.")

    media, body = result
    return StreamingResponse(
        body.iter_chunks(chunk_size=64 * 1024),
        media_type=media.content_type,
        headers={"Content-Length": str(media.size)},
        background=BackgroundTask(body.close),
    )
