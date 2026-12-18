import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { TazkoAuthGuard } from './common/auth.guard.js';
import { GlobalExceptionFilter } from './common/exception.filter.js';
import { RealtimeService } from './common/realtime.gateway.js';
import { StorageService } from './common/storage.service.js';
import { AdminController } from './modules/admin/admin.controller.js';
import { AiController } from './modules/ai/ai.controller.js';
import { BusinessAnalyticsService } from './modules/analytics/business-analytics.service.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { ChannelsController } from './modules/channels/channels.controller.js';
import { CommerceController } from './modules/commerce/commerce.controller.js';
import { CommunicationController } from './modules/communication/communication.controller.js';
import { CommunicationIntelligenceService } from './modules/communication/communication-intelligence.service.js';
import { EmailConnectorsService } from './modules/email/email-connectors.service.js';
import { EmailController } from './modules/email/email.controller.js';
import { EmailSyncService } from './modules/email/email-sync.service.js';
import { CalendarService } from './modules/executive-mail/calendar.service.js';
import { ExecutiveMailController } from './modules/executive-mail/executive-mail.controller.js';
import { ExecutiveMailService } from './modules/executive-mail/executive-mail.service.js';
import { FinanceController } from './modules/finance/finance.controller.js';
import { FinanceService } from './modules/finance/finance.service.js';
import { HealthController } from './modules/health/health.controller.js';
import { InboxController } from './modules/inbox/inbox.controller.js';
import { KhataController } from './modules/khata/khata.controller.js';
import { NextGenController } from './modules/nextgen/nextgen.controller.js';
import { NextGenService } from './modules/nextgen/nextgen.service.js';
import { PublicPortalController } from './modules/nextgen/public-portal.controller.js';
import { StorageController } from './modules/storage/storage.controller.js';
import { TranscriptNormalizerService } from './modules/voice/transcript-normalizer.service.js';
import { VoiceOrchestratorService } from './modules/voice/voice-orchestrator.service.js';
import { VoiceToolsService } from './modules/voice/voice-tools.service.js';
import { VoiceController } from './modules/voice/voice.controller.js';
import { WorkspacesController } from './modules/workspaces/workspaces.controller.js';

@Module({
  controllers: [
    HealthController,
    AuthController,
    WorkspacesController,
    ChannelsController,
    EmailController,
    ExecutiveMailController,
    CommunicationController,
    InboxController,
    AiController,
    CommerceController,
    KhataController,
    FinanceController,
    NextGenController,
    PublicPortalController,
    StorageController,
    VoiceController,
    AdminController,
  ],
  providers: [
    RealtimeService,
    StorageService,
    EmailConnectorsService,
    EmailSyncService,
    CalendarService,
    ExecutiveMailService,
    CommunicationIntelligenceService,
    TranscriptNormalizerService,
    VoiceOrchestratorService,
    VoiceToolsService,
    FinanceService,
    BusinessAnalyticsService,
    NextGenService,
    { provide: APP_GUARD, useClass: TazkoAuthGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}
