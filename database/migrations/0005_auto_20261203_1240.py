from tortoise import migrations
from tortoise.migrations import operations as ops
from database.models import Sender
from tortoise import fields

class Migration(migrations.Migration):
    dependencies = [('models', '0004_auto_20261203_1238')]

    initial = False

    operations = [
        ops.AlterField(
            model_name='Message',
            name='sender',
            field=fields.CharEnumField(default=Sender.USER, description='USER: user\nASSISTANT: assistant', enum_type=Sender, max_length=10),
        ),
    ]
