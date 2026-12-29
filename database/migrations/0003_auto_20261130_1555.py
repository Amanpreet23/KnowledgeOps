from tortoise import migrations
from tortoise.migrations import operations as ops
from database.models import IngestStatus
from tortoise.fields.base import OnDelete
from uuid import uuid4
from tortoise import fields

class Migration(migrations.Migration):
    dependencies = [('models', '0002_auto_20261113_1722')]

    initial = False

    operations = [
        ops.CreateModel(
            name='Document',
            fields=[
                ('id', fields.UUIDField(primary_key=True, default=uuid4, unique=True, db_index=True)),
                ('path', fields.CharField(unique=True, max_length=500)),
                ('name', fields.CharField(max_length=255)),
                ('content_hash', fields.CharField(max_length=64)),
                ('chunk_count', fields.IntField(default=0)),
                ('status', fields.CharEnumField(default=IngestStatus.PENDING, description='PENDING: pending\nINDEXED: indexed\nFAILED: failed', enum_type=IngestStatus, max_length=7)),
                ('error', fields.TextField(null=True, unique=False)),
                ('last_ingested_at', fields.DatetimeField(null=True, auto_now=False, auto_now_add=False)),
                ('created_at', fields.DatetimeField(auto_now=False, auto_now_add=True)),
            ],
            options={'table': 'documents', 'app': 'models', 'pk_attr': 'id'},
            bases=['Model'],
        ),
        ops.CreateModel(
            name='ChunkMetadata',
            fields=[
                ('id', fields.CharField(primary_key=True, unique=True, db_index=True, max_length=600)),
                ('document', fields.ForeignKeyField('models.Document', source_field='document_id', db_constraint=True, to_field='id', related_name='chunks', on_delete=OnDelete.CASCADE)),
                ('chunk_index', fields.IntField()),
                ('section', fields.TextField(unique=False)),
                ('created_at', fields.DatetimeField(auto_now=False, auto_now_add=True)),
            ],
            options={'table': 'chunks', 'app': 'models', 'unique_together': (('document', 'chunk_index'),), 'pk_attr': 'id'},
            bases=['Model'],
        ),
    ]
