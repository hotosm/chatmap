"""
This FastAPI application serves as the backend for the system that ingests
real-time messages from a Redis stream and stores them in a database.
These messages are then used to generate a GeoJSON-based map showing locations
and related content.
"""

import asyncio
import csv
import io
import json
import logging
import os
import zipfile
from collections import defaultdict
from io import BytesIO
from pathlib import Path
from typing import Annotated, Dict, List
from uuid import uuid4

import boto3
import httpx
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from fastapi import (
    APIRouter,
    Depends,
    FastAPI,
    File,
    HTTPException,
    Request,
    UploadFile,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import (
    FileResponse,
    HTMLResponse,
    JSONResponse,
    StreamingResponse,
)
from geoalchemy2.shape import to_shape
from hotosm_auth_fastapi import CurrentUser, CurrentUserOptional, setup_auth
from pydantic import ValidationError
from sqlalchemy import func, or_, select
from sqlalchemy.exc import MultipleResultsFound, NoResultFound
from sqlalchemy.orm import Session

from api.v2 import router as v2_router
from api.v2.errors import ApiError, api_error_response
from bot.configured_messages import BotStep
from db import (
    Map,
    MapMember,
    Point,
    SharePermission,
    get_db_session,
    get_or_create_live_map,
)
from schemas import (
    AddPointsFeatureCollection,
    AddPointsResult,
    BotConfiguredMessage,
    BotMaxAttemptsMessages,
    BotSetup,
    BotSetupResult,
    BotTemplateOption,
    FeatureCollection,
    PointTags,
    SaveMapFeatureCollection,
    SaveMapResult,
    SaveMediaResponse,
    UpdateMap,
)
from settings import (
    API_URL,
    API_VERSION,
    CORS_ORIGINS,
    DEBUG,
    ENABLE_GROUP_MESSAGES,
    ENABLE_OUTBOUND,
    MEDIA_FOLDER,
    S3_ACCESS_KEY,
    S3_BUCKET_NAME,
    S3_ENDPOINT_URL,
    S3_SECRET_KEY,
    SERVER_URL,
)
from store.bot_configured_messages_store import (
    BotMessage,
    configured_messages,
    update_configured_messages,
)
from store.bot_configuration_store import BotConfiguration

from store.bot_setup.store import bot_active_after_unlinking
from store.permissions import EDIT_PLACES, OWNER, SEE, actions_of, role_of
from store.point_tags_store import PointTagsStore
from store.survey_responses_store import SurveyResponsesStore
from stream import clean_user_stream, stream_listener

# Logs
logging.basicConfig(
    format='[API] %(levelname)s: %(message)s',
    level=logging.DEBUG if DEBUG else logging.INFO,
    datefmt='%Y-%m-%d %H:%M:%S'
)
logger = logging.getLogger(__name__)

# FastAPI App Initialization
app = FastAPI(debug=DEBUG)
prefix = f"v{API_VERSION}"
api_router = APIRouter(prefix=f"/{prefix}")

# Setup Hanko auth
setup_auth(app)

# Scheduler for background tasks (e.g., get messages and update maps)
scheduler = AsyncIOScheduler()

# CORS Middleware Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MEDIA_TYPE = defaultdict(lambda: "application/octet-stream", {
    ".jpg": "image/jpeg",
    ".png": "image/png",
    ".mp4": "video/mp4",
    ".opus": "audio/opus",
})


# How long a QR code is waited for, in seconds
QR_TIMEOUT = 30


# QR Code Endpoint
@api_router.get("/qr", response_class=StreamingResponse)
async def qr(user: CurrentUser):
    """
    Retrieve a QR code image for linking devices

    Args:
        user (CurrentUser): Authenticated user.

    Returns:
        StreamingResponse: Streamed image response.
    """
    # The connector logs out the session it had before making a new one: it can take over 5 seconds
    async with httpx.AsyncClient(timeout=QR_TIMEOUT) as client:
        response = await client.get(f'{SERVER_URL}/start-qr?session={user.id}')
        if response.status_code != 200:
            logger.warning(f'Failed to get QR code: {user.id}')
            raise HTTPException(status_code=502, detail="Failed to get QR code")

        if "image" not in response.headers.get("Content-Type", ""):
            raise HTTPException(status_code=400, detail="URL did not return an image")

        return StreamingResponse(BytesIO(response.content), media_type="image/png")


# Session Status Endpoint
@api_router.get("/status")
async def status(
        user: CurrentUser,
) -> Dict[str, str]:
    """
    Get the current session status of the linked device.

    Args:
        user (CurrentUser): Authenticated user.

    Returns:
        Dict[str, str]: Status of the session.
    """
    async with httpx.AsyncClient() as client:
        response = await client.get(f'{SERVER_URL}/status?session={user.id}')
        if response.status_code != 200:
            raise HTTPException(status_code=502, detail="Failed to get session")
        status_response = response.json()
        return {'status': status_response['status']}


# Logout Endpoint
@api_router.get("/logout")
async def logout(user: CurrentUser) -> Dict[str, str]:
    """
    Log out the linked device.

    Args:
        user (CurrentUser): Authenticated user.

    Returns:
        Dict[str, str]: Confirmation of logout.
    """
    async with httpx.AsyncClient() as client:
        await clean_user_stream(user.id)
        response = await client.get(f'{SERVER_URL}/logout?session={user.id}')
        if response.status_code != 200:
            raise HTTPException(status_code=502, detail="Failed to logout")
        return {'status': "logged out"}


# List user maps endpoint
@api_router.get("/user/{user_id}/map")
async def list_user_maps(
        user_id: str,
        db: Session = Depends(get_db_session),
):
    return list_maps_result(user_id, db)


# List maps endpoint
@api_router.get("/map")
async def list_maps(
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    return list_maps_result(user.id if user else None, db, shared=True)


# Function for listing maps
def list_maps_result(
        userId: str,
        db: Session,
        shared: bool = False,
):
    """
    List maps

    Args:
        user (CurrentUserOptional): Authenticated user (optional)
        db (Session): Database session.

    Returns:
        List[Dict[str, str]]: List of maps
    """
    subq = (
        select(func.count(Point.id).label("count"), Point.map_id)
        .group_by(Point.map_id)
        .subquery()
    )
    member = MapMember.__table__.alias("member")
    if userId:
        map_filter = Map.owner_id == userId
        # With shared, also the maps where the user has a role
        if shared:
            map_filter = or_(map_filter, member.c.user_id.isnot(None))
    else:
        map_filter = Map.sharing == SharePermission.PUBLIC
    maps = db.execute(
        select(Map, func.coalesce(subq.c.count, 0), member.c.role)
        .outerjoin(subq, Map.id == subq.c.map_id)
        .outerjoin(member, (member.c.map_id == Map.id) & (member.c.user_id == userId))
        .where(map_filter)
        .where(or_(Map.is_live, subq.c.count.isnot(None)))
        .order_by(Map.created_at.desc())
    )

    results = []
    for map_obj, count, role in maps:
        centroid = map_obj.centroid
        if centroid:
            geom = to_shape(centroid)
            centroid_coords = [geom.y, geom.x]
        else:
            centroid_coords = None

        results.append({
            "id": map_obj.id,
            "name": map_obj.name,
            "updated_at": map_obj.updated_at,
            "sharing": map_obj.sharing,
            "is_live": map_obj.is_live,
            "bot_active": map_obj.bot_active,
            "count": count,
            "centroid": centroid_coords,
            "role": OWNER if userId and map_obj.owner_id == userId else role,
        })
    return results


@api_router.post("/map/media")
async def save_media(
        user: CurrentUser,
        file: Annotated[UploadFile, File()],
) -> SaveMediaResponse:
    s3_client_kwargs = {
        'endpoint_url': S3_ENDPOINT_URL,
    }
    if S3_ACCESS_KEY:
        s3_client_kwargs['aws_access_key_id'] = S3_ACCESS_KEY
    if S3_SECRET_KEY:
        s3_client_kwargs['aws_secret_access_key'] = S3_SECRET_KEY

    s3_client = boto3.client('s3', **s3_client_kwargs)

    ext = Path(file.filename).suffix
    filename = str(uuid4()) + ext
    resp = s3_client.put_object(
        Bucket=S3_BUCKET_NAME,
        Key=filename,
        Body=await file.read(),
        ContentType=file.content_type,
    )

    return SaveMediaResponse(uri=f"{API_URL}/v1/media/{filename}")


@api_router.post("/map")
async def create_map(
        map_data: SaveMapFeatureCollection,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> SaveMapResult:
    with db.begin():
        new_map = Map(owner_id=user.id, name=map_data.name, description=map_data.description)
        db.add(new_map)
        db.flush()

        db.add_all([Point(
            geom=f"POINT ({feature.geometry.coordinates[0]} {feature.geometry.coordinates[1]})",
            message=feature.properties.message,
            username=feature.properties.username,
            time=feature.properties.time,
            file=feature.properties.file,
            tags=feature.properties.tags,
            removed=feature.properties.removed or False,
            map_id=new_map.id,
        ) for feature in map_data.features])

    return SaveMapResult(id=new_map.id, name=new_map.name)


@api_router.post("/map/{map_id}/points/")
async def add_points_to_map(
        map_id: str,
        map_data: AddPointsFeatureCollection,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
):
    """
    Add points to an existing map

    Args:
        map_id (str): Unique identifier of the map.
        map_data (dict): FeatureCollection with the new points
        user: Authenticated user
        db (Session): Database session.

    Returns:
        Dict[str, str]: Updated map ID
    """
    map = db.get(Map, map_id)

    if map is None or map.owner_id != user.id:
        raise HTTPException(
            status_code=404,
            detail="Map not found",
        )

    db.add_all([Point(
        geom=f"POINT ({feature.geometry.coordinates[0]} {feature.geometry.coordinates[1]})",
        message=feature.properties.message,
        username=feature.properties.username,
        time=feature.properties.time,
        file=feature.properties.file,
        tags=feature.properties.tags,
        removed=feature.properties.removed or False,
        map_id=map.id,
    ) for feature in map_data.features])
    db.commit()

    return AddPointsResult(id=map_id, count=len(map_data.features))


@api_router.delete("/map/{map_id}")
async def delete_map(
        map_id: str,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
):
    map = db.get(Map, map_id)

    if map is None or map.owner_id != user.id:
        raise HTTPException(
            status_code=404,
            detail="Map not found",
        )

    # Delete media associated with the map
    s3_client_kwargs = {
        'endpoint_url': S3_ENDPOINT_URL,
    }
    if S3_ACCESS_KEY:
        s3_client_kwargs['aws_access_key_id'] = S3_ACCESS_KEY
    if S3_SECRET_KEY:
        s3_client_kwargs['aws_secret_access_key'] = S3_SECRET_KEY

    s3_client = boto3.client('s3', **s3_client_kwargs)

    for point in map.points:
        if not point.file:
            continue

        filename = point.file.rsplit("/", 1)

        resp = s3_client.delete_object(
            Bucket=S3_BUCKET_NAME,
            Key=filename[-1],
        )

    db.delete(map)
    db.commit()

    return


@api_router.get("/media_player/{media_url}", response_class=HTMLResponse)
async def get_video_player(
        media_url: str,
        request: Request,
):
    """
    Retrieve HTML for a video player

    Args:
        file (str): Media file URL
        request (Request): FastAPI request object.

    Returns:
        HTML for a video player
    """
    html_response = f"""
    <!DOCTYPE html>
    <html>
    <head><title>Video</title></head>
    <body>
    """

    if media_url.endswith("mp4"):
        html_response += f"""
        <video width="490" height="350" style="background-color: #111; border-radius: 4px" controls>
        <source src="{API_URL}/v{API_VERSION}/media?filename={media_url}" type="video/mp4">
        Your browser does not support the video tag.
        </video>
        """
    elif (media_url.endswith("ogg") or
          media_url.endswith("opus") or
          media_url.endswith("mp3") or
          media_url.endswith("m4a") or
          media_url.endswith("wav")
    ):
        file_type = media_url[-4:] if media_url.endswith("opus") else media_url[-3:]
        html_response += f"""
        <audio width="490" height="68" style="background-color: #111; border-radius: 4px" controls>
        <source src="{API_URL}/v{API_VERSION}/media?filename={media_url}" type="audio/{file_type}">
        Your browser does not support the audio tag.
        </audio>
        """

    html_response += """
    </body>
    </html>
    """
    return html_response


# Retrieve HTML for embedded media (image/video/audio)
def html_for_embedded_media(file):
    if file and "media/" in file:
        filename = file.split("=")[1] if "=" in file else file.split("media/")[1]
        file_url = f"{API_URL}/v{API_VERSION}/media_player/{filename}"
        if file.endswith("jpg") or file.endswith("jpeg"):
            return f"<img src=\"{file}\" />"
        elif file.endswith("mp4"):
            return f"<iframe width=\"495\" height=\"365\" src=\"{file_url}\" title=\"Video player\" scrolling=\"no\" frameborder=\"0\"></iframe>"
        elif (file.endswith("ogg") or
              file.endswith("opus") or
              file.endswith("mp3") or
              file.endswith("m4a") or
              file.endswith("wav")
        ):
            return f"<iframe width=\"495\" height=\"65\" src=\"{file_url}\" title=\"Audio player\" scrolling=\"no\" frameborder=\"0\"></iframe>"
    else:
        return "Location only"


def _role(db, map_obj, user):
    """The role of the user in the map (see store.permissions), or None."""
    return role_of(db, map_obj, user.id if user else None)


async def map_response(db, map_obj, role):
    # Filter points by map id
    base_filter = Point.map_id == map_obj.id
    actions = actions_of(role)

    # Removed points are only for who can bring them back
    if EDIT_PLACES not in actions:
        base_filter = base_filter & (Point.removed == False)

    points = (
        db.query(
            Point.id,
            Point.message,
            Point.name,
            func.ST_Y(Point.geom).label("lat"),
            func.ST_X(Point.geom).label("lon"),
            Point.username,
            Point.time,
            Point.file,
            Point.removed,
            Point.place,
            Point.tags,
            Point.contributor_id,
        )
        .filter(base_filter)
        .all()
    )

    survey_by_point = await SurveyResponsesStore.responses_for_points(
        map_id=map_obj.id, point_ids=[point.id for point in points]
    )

    return {
        "id": map_obj.id,
        "sharing": map_obj.sharing.value,
        "name": map_obj.name,
        "description": map_obj.description,
        "owner": role == OWNER,
        "role": role,
        "actions": sorted(actions),
        "is_live": map_obj.is_live,
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "time": point.time,
                    "message": point.message or "",
                    # The name of a place; a report has none
                    "name": point.name,
                    "file": point.file,
                    "file_embedded": html_for_embedded_media(point.file),
                    "tags": point.tags or "",
                    "id": point.id,
                    "removed": point.removed,
                    "place": point.place,
                    # Sent by a contributor of the app; else made on the dashboard or shared in a chat
                    "from_app": point.contributor_id is not None,
                    "survey": survey_by_point.get(point.id, []),
                },
                "geometry": {
                    "type": "Point",
                    "coordinates": [point.lon, point.lat],
                }
            }
            for point in points
        ]
    }


async def with_tags(map_obj, map):
    """
    A map with what each point shows now for each key of the map (see
    PointTagsStore.shown_tags), as one property per key: "Status": "Closed".
    A property the point already has is not replaced.
    """
    shown = await PointTagsStore.shown_tags(map_obj.id)
    for feature in map["features"]:
        properties = feature["properties"]
        for key, value in shown.get(properties["id"], {}).items():
            properties.setdefault(key, value)
    return map


@api_router.get("/map/new", response_model=FeatureCollection)
async def get_map(
        request: Request,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
):
    """
    Retrieve private map data (GeoJSON) for the authenticated user.

    Args:
        request (Request): FastAPI request object.
        user (CurrentUser): Authenticated user.
        db (Session): Database session.

    Returns:
        FeatureCollection: GeoJSON FeatureCollection of points.
    """
    map_id = get_or_create_live_map(db, user.id)
    map_obj: Map = db.get(Map, map_id)

    return await map_response(db, map_obj, OWNER)


class UTF8JSONResponse(JSONResponse):
    media_type = "application/json; charset=utf-8"


@api_router.get(
    "/map/{map_id}", response_model=FeatureCollection, status_code=200,
    response_class=UTF8JSONResponse,
)
async def get_public_map(
        map_id: str,
        request: Request,
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    """
    Retrieve public map data (GeoJSON) for a given map ID.

    Args:
        map_id (str): Unique identifier of the map.
        request (Request): FastAPI request object.
        db (Session): Database session.

    Returns:
        FeatureCollection: GeoJSON FeatureCollection of points.
    """
    map_obj: Map = db.get(Map, map_id)
    if not map_obj:
        raise HTTPException(status_code=404, detail="Map not found.")

    role = _role(db, map_obj, user)
    if map_obj.sharing == SharePermission.PUBLIC or SEE in actions_of(role):
        return await map_response(db, map_obj, role)
    # The map is private: who is not logged in may log in to see it; who is, without a role in it, cannot
    raise HTTPException(
        status_code=403 if user else 401,
        detail="Unauthorized: the requested map is not publicly shared."
    )


# Toggle Map Sharing Permission
@api_router.put("/map/{map_id}/share/")
async def status(
        map_id: str,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> Dict[str, str]:
    """
    Toggle sharing permission of the user's map between private and public.

    Args:
        map_id (str): Unique identifier of the map.
        user (CurrentUser): Authenticated user.
        db (Session): Database session.

    Returns:
        Dict[str, str]: Updated map ID and sharing status.
    """
    map_obj: Map = db.get(Map, map_id)
    if map_obj and user and map_obj.owner_id == user.id:
        sharing = (
            SharePermission.PUBLIC
            if map_obj.sharing == SharePermission.PRIVATE
            else SharePermission.PRIVATE
        )
        map_obj.sharing = sharing
        db.commit()
        return {"map_id": map_id, "sharing": map_obj.sharing.value}
    else:
        # User is not owner of the map
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )


# Unlink a live map
@api_router.put("/map/{map_id}/unlink/")
async def unlink_map(
        map_id: str,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> Dict[str, bool]:
    """
    Stop the map from receiving data from a linked device.

    The bot stays on only if it also works on the app and has survey
    questions: the map no longer receives anything from WhatsApp, but its
    contributors keep mapping with the app.

    Args:
        map_id (str): Unique identifier of the map.
        user (CurrentUser): Authenticated user.
        db (Session): Database session.

    Returns:
        Dict[str, str]: Updated map ID and is_live status.
    """
    map_obj: Map = db.get(Map, map_id)
    if map_obj and user and map_obj.owner_id == user.id:
        map_obj.is_live = False
        map_obj.bot_active = bot_active_after_unlinking(db, map_id, map_obj.bot_active)
        db.commit()
        await clean_user_stream(user.id)
        return {"is_live": map_obj.is_live}
    else:
        # User is not owner of the map
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )


def _max_attempts_message(attempts: BotMaxAttemptsMessages) -> dict:
    return {
        "id": attempts.id,
        "bot_step": BotStep.MAX_ATTEMPTS,
        "position": None,
        "prompt": attempts.notify_message,
        "error_message": None,
        "options": [],
        "max_attempts_quantity": attempts.max_attempts_quantity,
        "to_restart": attempts.to_restart,
        "to_cancel": attempts.to_cancel,
    }


def bot_setup_result(bot_configuration: BotConfiguration, rows: List[BotMessage], bot_active: bool = False) -> BotSetupResult:
    attempts_row = next((row for row in rows if row.bot_step == BotStep.MAX_ATTEMPTS), None)

    max_attempts_messages = BotMaxAttemptsMessages(
        id=attempts_row.id,
        max_attempts_quantity=attempts_row.max_attempts_quantity,
        notify_message=attempts_row.content,
        to_restart=attempts_row.to_restart,
        to_cancel=attempts_row.to_cancel,
    ) if attempts_row else BotMaxAttemptsMessages()

    return BotSetupResult(
        keyword=bot_configuration.keyword,
        bot_active=bot_active,
        messages=[
            BotConfiguredMessage(
                id=row.id,
                bot_step=row.bot_step,
                position=row.position,
                prompt=row.content,
                error_message=row.error_message,
                options=row.options or [],
            )
            for row in rows
            if row.bot_step != BotStep.MAX_ATTEMPTS
        ],
        max_attempts_messages=max_attempts_messages,
    )


# Get the bot configuration of a map
@api_router.get("/map/{map_id}/bot/")
async def get_bot_setup(
        map_id: str,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> BotSetupResult:
    map_obj: Map = db.get(Map, map_id)
    if map_obj and user and map_obj.owner_id == user.id:
        bot_configuration = db.execute(
            select(BotConfiguration).where(BotConfiguration.map_id == map_id)
        ).scalar_one_or_none()
        if bot_configuration is None:
            return BotSetupResult(bot_active=map_obj.bot_active)
        rows = configured_messages(bot_configuration.id)
        return bot_setup_result(bot_configuration, rows, bot_active=map_obj.bot_active)
    else:
        # User is not owner of the map
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )


# Save the bot configuration of a map
@api_router.put("/map/{map_id}/bot/")
async def set_bot_setup(
        map_id: str,
        bot_data: BotSetup,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> BotSetupResult:
    map_obj: Map = db.get(Map, map_id)
    if map_obj and user and map_obj.owner_id == user.id:
        bot_configuration = db.execute(
            select(BotConfiguration).where(BotConfiguration.map_id == map_id)
        ).scalar_one_or_none()
        if bot_configuration is None:
            bot_configuration = BotConfiguration(map_id=map_id, keyword=bot_data.keyword)
            db.add(bot_configuration)
        else:
            bot_configuration.keyword = bot_data.keyword
        # Materialize the id of a new configuration before the messages are
        # written against it; everything is committed in one transaction.
        db.flush()
        rows = update_configured_messages(
            map_configuration_id=bot_configuration.id,
            messages=[message.model_dump() for message in bot_data.messages]
                     + [_max_attempts_message(bot_data.max_attempts_messages)],
            db=db,
        )
        map_obj.bot_active = bot_data.bot_active
        db.commit()
        return bot_setup_result(bot_configuration, rows, bot_active=map_obj.bot_active)
    else:
        # User is not owner of the map
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )


def _is_complete_bot(result: BotSetupResult) -> bool:
    try:
        BotSetup(
            keyword=result.keyword,
            bot_active=True,
            messages=result.messages,
            max_attempts_messages=result.max_attempts_messages,
        )
        return True
    except ValidationError:
        return False


@api_router.get("/bot/templates")
async def get_bot_templates(
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> List[BotTemplateOption]:
    if not user:
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )

    candidates = list(db.execute(
        select(Map)
        .where(Map.owner_id == user.id)
        .order_by(Map.created_at.desc())
    ).scalars())

    configs_by_map = {}
    if candidates:
        configs = db.execute(
            select(BotConfiguration).where(BotConfiguration.map_id.in_([candidate.id for candidate in candidates]))
        ).scalars()
        for config in configs:
            configs_by_map[config.map_id] = config

    rows_by_config = defaultdict(list)
    if configs_by_map:
        rows = db.execute(
            select(BotMessage).where(BotMessage.bot_configuration_id.in_([config.id for config in configs_by_map.values()]))
        ).scalars()
        for row in rows:
            rows_by_config[row.bot_configuration_id].append(row)

    return [
        BotTemplateOption(id=candidate.id, name=candidate.name)
        for candidate in candidates
        if candidate.id in configs_by_map
        and _is_complete_bot(bot_setup_result(
            configs_by_map[candidate.id],
            rows_by_config[configs_by_map[candidate.id].id],
            bot_active=candidate.bot_active,
        ))
    ]


# Update map
@api_router.put("/map/{map_id}")
async def status(
        map_id: str,
        map_data: UpdateMap,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
) -> Dict[str, str]:
    """
    Edit user's map title, description

    Args:
        map_id (str): Unique identifier of the map.
        title (str): Map's title
        description (str): Map's description
        db (Session): Database session.

    Returns:
        Dict[str, str]: Updated map ID, title and descrition.
    """
    map_obj: Map = db.get(Map, map_id)
    if map_obj and user and map_obj.owner_id == user.id:
        map_obj.name = map_data.name
        map_obj.description = map_data.description
        db.commit()
        return {"map_id": map_id, "name": map_obj.name, "description": map_obj.description}
    else:
        # User is not owner of the map
        raise HTTPException(
            status_code=401,
            detail="Unauthorized."
        )


@api_router.put("/point/{point_id}/remove/")
async def remove_point(
        point_id: str,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
):
    point_obj: Point = db.get(Point, point_id)
    if point_obj:
        map_obj = point_obj.map
        if EDIT_PLACES in actions_of(_role(db, map_obj, user)):
            point_obj.removed = not point_obj.removed
            db.commit()
            return {"removed": point_obj.removed}
        else:
            # The role of the user does not let them edit the places of the map
            raise HTTPException(
                status_code=401,
                detail="Unauthorized."
            )
    raise HTTPException(
        status_code=404,
        detail="Point not found",
    )


@api_router.put("/point/{point_id}/tags/")
async def update_point_tags(
        point_id: str,
        tags: PointTags,
        user: CurrentUser,
        db: Session = Depends(get_db_session),
):
    point_obj: Point = db.get(Point, point_id)
    if point_obj:
        map_obj = point_obj.map
        if EDIT_PLACES in actions_of(_role(db, map_obj, user)):
            point_obj.tags = tags.tags
            db.commit()
            return {"tags": point_obj.tags}
        else:
            # The role of the user does not let them edit the places of the map
            raise HTTPException(
                status_code=401,
                detail="Unauthorized."
            )
    raise HTTPException(
        status_code=404,
        detail="Point not found",
    )


@api_router.get("/media/{filename}", response_class=StreamingResponse)
async def get_media(
        filename: str,
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    # first check if file is registered and accesible to the current user
    try:
        point = db.query(Point).filter(Point.file.like(f"%{filename}")).one()
    except NoResultFound:
        raise HTTPException(
            status_code=404,
            detail="Media not found",
        )
    except MultipleResultsFound:
        points = db.query(Point).filter(Point.file.like(f"%{filename}%")).all()
        point = points[0] if points else None
        if point:
            map_obj = point.map

            if map_obj.sharing != SharePermission.PUBLIC and SEE not in actions_of(_role(db, map_obj, user)):
                raise HTTPException(
                    status_code=404,
                    detail="Media not found",
                )
        else:
            raise HTTPException(
                status_code=404,
                detail="Media not found",
            )

    s3_client_kwargs = {
        'endpoint_url': S3_ENDPOINT_URL,
    }
    if S3_ACCESS_KEY:
        s3_client_kwargs['aws_access_key_id'] = S3_ACCESS_KEY
    if S3_SECRET_KEY:
        s3_client_kwargs['aws_secret_access_key'] = S3_SECRET_KEY

    s3_client = boto3.client('s3', **s3_client_kwargs)

    try:
        resp = s3_client.get_object(Bucket=S3_BUCKET_NAME, Key=filename)

        ext = Path(filename).suffix

        return StreamingResponse(
            resp['Body'],
            media_type=MEDIA_TYPE[ext],
            headers={
                'Accept-Ranges': 'bytes',
                'Content-Length': str(resp['ContentLength']),
            }
        )
    except s3_client.exceptions.NoSuchKey:
        raise HTTPException(
            status_code=404,
            detail="Media not found",
        )


# Media File Endpoint
@api_router.get("/media")
async def media(filename: str) -> Dict[str, str]:
    """
    Serve media files (images, videos, audio)

    Args:
        filename (str): Name of the media file.

    Returns:
        FileResponse or error message.
    """
    file_path = os.path.join(MEDIA_FOLDER, filename)
    if not os.path.isfile(file_path):
        return {"error": "File not found"}
    if filename[-3:] == "jpg":
        return FileResponse(path=file_path, media_type="image/jpeg")
    elif filename[-3:] == "mp4":
        return FileResponse(path=file_path, media_type="video/mp4")
    elif filename[-4:] == "opus":
        return FileResponse(path=file_path, media_type="audio/opus")
    return {"error": "Format unknown"}


# Protected User Info Endpoint
@api_router.get("/me")
async def me(user: CurrentUser):
    """
    Return information about the authenticated user.

    Args:
        user (CurrentUser): Authenticated user.

    Returns:
        Dict[str, str]: User info including ID, email, and username.
    """
    return {
        'user_id': user.id,
        'email': user.email,
        'username': user.username,
    }


# Export media
async def export_media(features, zf):
    async with httpx.AsyncClient() as client:
        for feature in features:
            fileUrl = feature['properties']['file']
            if not fileUrl:
                continue
            try:
                response = await client.get(fileUrl)
                response.raise_for_status()  # Raise for 4xx/5xx
                content = response.content
                # Get filename
                filename = fileUrl.replace("media?filename=", "/")
                filename = filename[filename.rfind("/") + 1:]
                # Update file properties
                feature['properties']['file_url'] = feature['properties']['file']
                feature['properties']['file'] = filename
                # Add file to zip
                zf.writestr(filename, content)
            except httpx.HTTPError as e:
                logger.error(f"Failed to download: {str(e)}")


# Export map as Zip (GeoJSON + media)
@api_router.get("/export/{map_id}", response_model=None)
async def export(
        map_id: str,
        request: Request,
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    """
    Export map for download (Zip w/ GeoJSON and media) for a given map ID.

    Args:
        map_id (str): Unique identifier of the map.
        request (Request): FastAPI request object.
        db (Session): Database session.

    Returns:
        StreamingResponse
    """

    # Get map
    map_obj: Map = db.get(Map, map_id)
    role = _role(db, map_obj, user) if map_obj else None
    if map_obj and SEE in actions_of(role):
        map = await with_tags(map_obj, await map_response(db, map_obj, role))
        memory_file = io.BytesIO()
        with zipfile.ZipFile(memory_file, 'w', zipfile.ZIP_DEFLATED) as zf:
            # Get map files
            await export_media(map['features'], zf)
            # Replace 'id' by '_chatmapId'
            map['_chatmapId'] = map['id']
            del map['id']
            zf.writestr(f"chatmap_{map_id}.geojson", json.dumps(map, default=str))
        memory_file.seek(0)
        return StreamingResponse(
            memory_file,
            media_type="application/zip",
            headers={"Content-Disposition": f"attachment; filename=chatmap_{map_id}.zip"}
        )
    else:
        # Map is not public – reject the request
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: the requested map is not publicly shared."
        )


def map_to_csv(features):
    """
    Convert a map dictionary to a CSV.

    Columns: file, lon, lat, capture_time (RFC 3339), plus one column per
    survey question, with the answer as its value.
    """
    base_fields = ["file", "lon", "lat", "capture_time"]
    survey_fields = []
    rows = []
    for feature in features:
        props = feature.get("properties", {})
        geometry = feature.get("geometry", {})
        coordinates = geometry.get("coordinates", [])

        # Extract fields
        file_name = props.get("file", "")
        lon = coordinates[0] if len(coordinates) >= 2 else ""
        lat = coordinates[1] if len(coordinates) >= 2 else ""

        # Time parsing
        time_input = props.get("time", "")
        capture_time = None
        if time_input:
            try:
                capture_time = time_input.strftime("%Y-%m-%dT%H:%M:%SZ")
            except ValueError:
                capture_time = None

        if file_name and lon and lat and capture_time:
            row = {
                "file": file_name,
                "lon": lon,
                "lat": lat,
                "capture_time": capture_time
            }
            for answer in props.get("survey", []):
                question = answer["question"]
                if question not in survey_fields:
                    survey_fields.append(question)
                row[question] = answer["answer"]
            rows.append(row)

    # Write output
    output_buffer = io.StringIO()
    fieldnames = base_fields + survey_fields
    writer = csv.DictWriter(output_buffer, fieldnames=fieldnames)
    writer.writeheader()
    writer.writerows(rows)
    csv_string = output_buffer.getvalue()
    output_buffer.close()

    return csv_string


# Export map as Zip (CSV + media)
@api_router.get("/export/csv/{map_id}", response_model=None)
async def export(
        map_id: str,
        request: Request,
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    """
    Export map for download (Zip w/ CSV and media) for a given map ID.

    Args:
        map_id (str): Unique identifier of the map.
        request (Request): FastAPI request object.
        db (Session): Database session.

    Returns:
        StreamingResponse
    """

    # Get map
    map_obj: Map = db.get(Map, map_id)
    role = _role(db, map_obj, user) if map_obj else None
    if map_obj and SEE in actions_of(role):
        map = await map_response(db, map_obj, role)
        memory_file = io.BytesIO()
        with zipfile.ZipFile(memory_file, 'w', zipfile.ZIP_DEFLATED) as zf:
            # Get map files
            await export_media(map['features'], zf)
            # Replace 'id' by '_chatmapId'
            map['_chatmapId'] = map['id']
            del map['id']
            zf.writestr(f"chatmap_{map_id}.csv", map_to_csv(map['features']))
        memory_file.seek(0)
        return StreamingResponse(
            memory_file,
            media_type="application/zip",
            headers={"Content-Disposition": f"attachment; filename=chatmap_{map_id}.zip"}
        )
    else:
        # Map is not public – reject the request
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: the requested map is not publicly shared."
        )


# Export map for UMap (survey answers flattened onto feature properties)
@api_router.get(
    "/export/umap/{map_id}", response_model=None,
    response_class=UTF8JSONResponse,
)
async def export_umap(
        map_id: str,
        request: Request,
        user: CurrentUserOptional,
        db: Session = Depends(get_db_session),
):
    """
    Export map data (GeoJSON) shaped for UMap.

    Each survey question becomes a property key on its feature, with the
    answer as its value, instead of a nested "survey" list.

    Args:
        map_id (str): Unique identifier of the map.
        request (Request): FastAPI request object.
        db (Session): Database session.

    Returns:
        dict: GeoJSON FeatureCollection with flattened survey properties.
    """
    map_obj: Map = db.get(Map, map_id)

    role = _role(db, map_obj, user) if map_obj else None
    if not (map_obj and (map_obj.sharing == SharePermission.PUBLIC or SEE in actions_of(role))):
        raise HTTPException(
            status_code=401,
            detail="Unauthorized: the requested map is not publicly shared."
        )

    map = await with_tags(map_obj, await map_response(db, map_obj, role))
    for feature in map['features']:
        survey = feature['properties'].pop('survey', [])
        for answer in survey:
            feature['properties'][answer['question']] = answer['answer']

    return map


# Include API Router
app.include_router(api_router)
app.include_router(v2_router)
app.add_exception_handler(ApiError, api_error_response)

from redis import asyncio as async_redis

from consumers.group_messages_listener import (
    GroupMessagesListener,
    prune_group_messages,
)
from consumers.listener import ConversationsStateListener


# On API startup
@api_router.on_event("startup")
async def startup_event():
    """
    Perform actions when the API starts up.
    Ensures media directory exists and starts the Redis stream listener.
    """
    print(f"Starting ...")
    global scheduler
    if not os.path.exists("media"):
        os.mkdir("media")
    asyncio.create_task(stream_listener())

    redis_host = os.getenv("REDIS_HOST", "localhost")
    redis_port = int(os.getenv("REDIS_PORT", 6379))
    client = async_redis.Redis(host=redis_host, port=redis_port, db=0, decode_responses=True)

    # Messages of the chat groups live maps listen to, with or without their bot.
    # Old ones are removed even with the switch off
    asyncio.create_task(prune_group_messages())
    if ENABLE_GROUP_MESSAGES:
        asyncio.create_task(GroupMessagesListener(client=client).start())

    if ENABLE_OUTBOUND:
        listener = ConversationsStateListener(client=client)
        asyncio.create_task(listener.start())


# On API shutdown
@api_router.on_event("shutdown")
async def shutdown_event():
    """
    Perform actions when the API shuts down.
    """
    print(f"Shutting down ...")
