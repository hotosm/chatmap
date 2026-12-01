from unittest.mock import MagicMock

from sqlalchemy.dialects import postgresql

from conversation_engine.device import Devices


async def test_the_bot_writes_to_the_devices_of_live_maps_with_the_bot_on_and_on_whatsapp():
    db = MagicMock()
    db.execute.return_value.scalars.return_value = ["user-1", "user-2"]

    devices = await Devices.devices_with_active_bot(db)

    assert devices == {"user-1", "user-2"}
    sql = str(db.execute.call_args.args[0].compile(dialect=postgresql.dialect()))
    assert "maps.is_live" in sql
    assert "maps.bot_active" in sql
    # A map without channels keeps only WhatsApp, as before channels existed
    assert "EXISTS (SELECT * \nFROM bot_channels \nWHERE bot_channels.map_id = maps.id AND bot_channels.channel" in sql
    assert "NOT (EXISTS (SELECT * \nFROM bot_channels \nWHERE bot_channels.map_id = maps.id))" in sql
