from tortoise import migrations
from tortoise.migrations import operations as ops
from database.models import Sender
from orjson import loads
from tortoise.fields.data import JSON_DUMPS
from tortoise import fields

class Migration(migrations.Migration):
    dependencies = [('models', '0003_auto_20261130_1555')]

    initial = False

    operations = [
        ops.AddField(
            model_name='Message',
            name='sender',
            field=fields.CharEnumField(default=Sender.USER, description='ASSISTANT: Assistant\nUSER: user', enum_type=Sender, max_length=10),
        ),
        ops.AddField(
            model_name='Message',
            name='sources',
            field=fields.JSONField(null=True, encoder=JSON_DUMPS, decoder=loads),
        ),
    ]
