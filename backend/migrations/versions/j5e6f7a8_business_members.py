"""Business-only memberships and single-use invitations."""

import sqlalchemy as sa
from alembic import op

revision = "j5e6f7a8"
down_revision = "i4d5e6f7"
branch_labels = None
depends_on = None


def upgrade():
    op.add_column(
        "memberships",
        sa.Column("business_only", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_table(
        "business_invitations",
        sa.Column("id", sa.String(), primary_key=True),
        sa.Column("tenant_id", sa.String(), sa.ForeignKey("organisations.id"), nullable=False),
        sa.Column("email", sa.String(), nullable=False),
        sa.Column("role", sa.String(), nullable=False),
        sa.Column("token_hash", sa.String(), nullable=False, unique=True),
        sa.Column("expires_at", sa.Float(), nullable=False),
        sa.Column("closed_at", sa.Float()),
        sa.UniqueConstraint("tenant_id", "email"),
    )


def downgrade():
    op.drop_table("business_invitations")
    op.drop_column("memberships", "business_only")
