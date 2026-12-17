# ============================================================================
#  Social Stats — Social Media Management & Marketing Platform
#  Author    : Chandrabhan Shekhawat
#  Company   : Gigai Kripa Services
#  Website   : https://gigaikripaservices.com/
#  Copyright (c) 2026 Chandrabhan Shekhawat / Gigai Kripa Services.
#  Released under the MIT License — see LICENSE. Keep this notice.
# ============================================================================
from django.contrib import admin
from .models import (
    Client, UserProfile, PlatformCredential, DailyMetric, SyncLog,
    ROISettings, ROIReport,
    CalendarPost, CalendarNote, PostingSchedule, SiteContent, LookupCollection, LookupItem,
    TelegramBot, TelegramUpdateLog, AIAgentConfig,
)

@admin.register(Client)
class ClientAdmin(admin.ModelAdmin):
    list_display = ['company', 'name', 'email', 'is_active', 'created_at']
    search_fields = ['company', 'name', 'email']

@admin.register(UserProfile)
class UserProfileAdmin(admin.ModelAdmin):
    list_display = ['user', 'role', 'client']
    list_filter = ['role']

@admin.register(PlatformCredential)
class CredentialAdmin(admin.ModelAdmin):
    list_display = ['client', 'platform', 'status', 'connected_at', 'expires_at']
    list_filter = ['platform', 'is_active']
    readonly_fields = ['connected_at', 'updated_at']

@admin.register(DailyMetric)
class DailyMetricAdmin(admin.ModelAdmin):
    list_display = ['client', 'platform', 'date', 'impressions', 'reach', 'clicks']
    list_filter = ['platform']
    date_hierarchy = 'date'

@admin.register(SyncLog)
class SyncLogAdmin(admin.ModelAdmin):
    list_display = ['client', 'platform', 'status', 'records_synced', 'started_at']
    list_filter = ['platform', 'status']


@admin.register(ROISettings)
class ROISettingsAdmin(admin.ModelAdmin):
    list_display  = ['client', 'total_budget_display', 'avg_sale_value', 'conversion_rate', 'updated_at']
    search_fields = ['client__company']

    def total_budget_display(self, obj):
        return f"{obj.currency_symbol}{obj.total_budget:,.2f}"
    total_budget_display.short_description = 'Total Budget'


@admin.register(ROIReport)
class ROIReportAdmin(admin.ModelAdmin):
    list_display   = ['client', 'month', 'year', 'total_investment', 'estimated_revenue', 'roi_percentage', 'generated_at']
    list_filter    = ['year', 'month']
    date_hierarchy = 'generated_at'
    search_fields  = ['client__company']


@admin.register(CalendarPost)
class CalendarPostAdmin(admin.ModelAdmin):
    list_display    = ['client', 'platform', 'status', 'post_type', 'title', 'scheduled_at', 'published_at', 'impressions', 'likes']
    list_filter     = ['platform', 'status', 'post_type']
    search_fields   = ['client__company', 'title', 'caption']
    date_hierarchy  = 'published_at'
    readonly_fields = ['impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'video_views', 'engagement_rate', 'created_at', 'updated_at']
    raw_id_fields   = ['client', 'post_metric', 'created_by']


@admin.register(CalendarNote)
class CalendarNoteAdmin(admin.ModelAdmin):
    list_display  = ['client', 'date', 'title', 'is_client_visible', 'created_at']
    list_filter   = ['is_client_visible']
    search_fields = ['client__company', 'title', 'note']
    raw_id_fields = ['client', 'created_by']


@admin.register(PostingSchedule)
class PostingScheduleAdmin(admin.ModelAdmin):
    list_display  = ['client', 'platform', 'day_of_week', 'hour', 'minute', 'is_active']
    list_filter   = ['platform', 'is_active']
    search_fields = ['client__company']
    raw_id_fields = ['client']


@admin.register(SiteContent)
class SiteContentAdmin(admin.ModelAdmin):
    list_display = ['key', 'title', 'is_public', 'last_updated', 'updated_at']
    list_filter = ['is_public']
    search_fields = ['key', 'title']


class LookupItemInline(admin.TabularInline):
    model = LookupItem
    extra = 0


@admin.register(LookupCollection)
class LookupCollectionAdmin(admin.ModelAdmin):
    list_display = ['key', 'title', 'is_public', 'updated_at']
    search_fields = ['key', 'title']
    list_filter = ['is_public']
    inlines = [LookupItemInline]


# ── AI agent ──────────────────────────────────────────────────────────────────
@admin.register(AIAgentConfig)
class AIAgentConfigAdmin(admin.ModelAdmin):
    list_display = ['client', 'is_enabled', 'model_tier', 'monthly_message_budget', 'updated_at']
    list_filter = ['is_enabled', 'model_tier']
    search_fields = ['client__company', 'business_name']
    readonly_fields = ['created_at', 'updated_at']


# ── Telegram ──────────────────────────────────────────────────────────────────
# The token and the webhook secret are never shown or editable here.
@admin.register(TelegramBot)
class TelegramBotAdmin(admin.ModelAdmin):
    list_display = ['client', 'bot_username', 'is_active', 'webhook_set_at', 'updated_at']
    list_filter = ['is_active']
    search_fields = ['bot_username', 'client__company']
    exclude = ['token_encrypted', 'webhook_secret']
    readonly_fields = ['bot_id', 'bot_username', 'bot_name', 'webhook_key', 'webhook_set_at',
                       'last_error', 'created_at', 'updated_at']


@admin.register(TelegramUpdateLog)
class TelegramUpdateLogAdmin(admin.ModelAdmin):
    list_display = ['bot', 'update_id', 'processed', 'created_at']
    list_filter = ['processed']
    readonly_fields = ['bot', 'update_id', 'payload', 'processed', 'error', 'created_at']
