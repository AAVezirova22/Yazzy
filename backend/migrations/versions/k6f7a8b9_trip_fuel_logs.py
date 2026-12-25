"""Engine displacement and measured trip fuel."""

import sqlalchemy as sa
from alembic import op

revision = "k6f7a8b9"
down_revision = "j5e6f7a8"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column("vehicles", sa.Column("engine_displacement_cc", sa.Integer()))
    op.create_table(
        "trip_fuel_logs",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("tenant_id", sa.String(), nullable=False),
        sa.Column("vehicle_id", sa.String(), nullable=False),
        sa.Column("start_at", sa.Float(), nullable=False),
        sa.Column("end_at", sa.Float(), nullable=False),
        sa.Column("litres", sa.Float(), nullable=False),
    )
    op.create_index("ix_trip_fuel_logs_tenant_id", "trip_fuel_logs", ["tenant_id"])
    op.create_index(
        "trip_fuel_logs_vehicle_time", "trip_fuel_logs", ["tenant_id", "vehicle_id", "start_at"]
    )
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_fuel_logs ENABLE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE trip_fuel_logs FORCE ROW LEVEL SECURITY")
        op.execute("""CREATE POLICY tenant_scope ON trip_fuel_logs
            USING (tenant_id = current_setting('app.tenant_id', true))
            WITH CHECK (tenant_id = current_setting('app.tenant_id', true))""")


def downgrade():
    op.drop_table("trip_fuel_logs")
    op.drop_column("vehicles", "engine_displacement_cc")
