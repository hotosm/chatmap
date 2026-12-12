import os

# Media
MEDIA_FOLDER="media"

# Debug
DEBUG = (os.getenv('CHATMAP_API_DEBUG', 'false').lower() == 'true')

# Feature flags
ENABLE_OUTBOUND = (os.getenv('CHATMAP_ENABLE_OUTBOUND', 'false').lower() == 'true')
# Keep the messages of the chat groups live maps listen to; off until a server is meant to keep them
ENABLE_GROUP_MESSAGES = (os.getenv('CHATMAP_ENABLE_GROUP_MESSAGES', 'false').lower() == 'true')

# API
API_URL = os.getenv("CHATMAP_API_URL", "http://localhost:8000")
API_VERSION = os.getenv("CHATMAP_API_VERSION", "1")

# Linked devices server
SERVER_URL = os.getenv("SERVER_URL", "http://localhost:8001")

# Security
ALGORITHM = "HS256"
CHATMAP_ENC_KEY = os.getenv("CHATMAP_ENC_KEY", "0123456789ABCDEF0123456789ABCDEF")

# Redis
STREAM_KEY = "messages"
CONSUMER_GROUP = "messages-proc"
CONSUMER_NAME = "messages-01"

# Expiring time for messages (in minutes)
EXPIRING_MIN = int(os.getenv("CHATMAP_EXPIRING_MIN", 30))
EXPIRING_MIN_MS = EXPIRING_MIN * 60 * 1000

# Database
CHATMAP_DB = os.getenv("CHATMAP_DB", "chatmap")
CHATMAP_DB_USER = os.getenv("CHATMAP_DB_USER", "admin")
CHATMAP_DB_PASSWORD = os.getenv("CHATMAP_DB_PASSWORD", "0123456789ABCDEF0123456789ABCDEF")
CHATMAP_DB_PORT = os.getenv("CHATMAP_DB_PORT", 5432)
CHATMAP_DB_HOST = os.getenv("CHATMAP_DB_HOST", "localhost")

# Stream listener time
STREAM_LISTENER_TIME = int(os.getenv("CHATMAP_STREAM_LISTENER_TIME", 10))
DISABLE_STREAM_CLEANUP = (os.getenv('CHATMAP_DISABLE_STREAM_CLEANUP', 'false').lower() == 'true')

# CORS setup
CORS_ORIGINS = os.getenv("CHATMAP_CORS_ORIGINS", "localhost,127.0.0.1,http://localhost:5173").split(",")

S3_ENDPOINT_URL = os.getenv("CHATMAP_S3_ENDPOINT_URL", "http://chatmap-minio:9000")
S3_BUCKET_NAME = os.getenv("CHATMAP_S3_BUCKET_NAME", "chatmapmedia")
S3_V2_BUCKET_NAME = os.getenv("CHATMAP_S3_V2_BUCKET_NAME", "chatmapmedia-v2")
S3_ACCESS_KEY = os.getenv("CHATMAP_S3_ACCESS_KEY", "minioadmin")
S3_SECRET_KEY = os.getenv("CHATMAP_S3_SECRET_KEY", "minioadmin")

# The login of HOT, to find an account by its email when someone is added to a map
HOT_LOGIN_URL = os.getenv("HOT_LOGIN_URL", os.getenv("HANKO_API_URL", "")).rstrip("/")
