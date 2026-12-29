from tortoise import migrations
from tortoise.migrations import operations as ops
from database.models import IngestStatus
from tortoise import fields

class Migration(migrations.Migration):
    dependencies = [('models', '0005_auto_20261203_1240')]

    initial = False

    operations = [
        ops.AlterField(
            model_name='Document',
            name='status',
            field=fields.CharEnumField(default=IngestStatus.PENDING, description='PENDING: pending\nINDEXED: indexed\nFAILED: failed\nPROCESSING: processing', enum_type=IngestStatus, max_length=10),
        ),
    ]
