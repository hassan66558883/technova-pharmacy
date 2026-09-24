import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ScheduleModule } from "@nestjs/schedule";
import { AllExceptionsFilter } from "./core/http/exception.filter.js";
import { AuthGuard, FeatureGuard, PermissionsGuard } from "./core/http/guards.js";
import { TransformInterceptor } from "./core/http/transform.interceptor.js";
import { AuditModule } from "./modules/audit/audit.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { BackupsModule } from "./modules/backups/backups.module.js";
import { CatalogueModule } from "./modules/catalogue/catalogue.module.js";
import { CodesModule } from "./modules/codes/codes.module.js";
import { CompanyModule } from "./modules/company/company.module.js";
import { CustomersModule } from "./modules/customers/customers.module.js";
import { DashboardModule } from "./modules/dashboard/dashboard.module.js";
import { DataImportModule } from "./modules/data-import/data-import.module.js";
import { FinanceModule } from "./modules/finance/finance.module.js";
import { NotificationsModule } from "./modules/notifications/notifications.module.js";
import { OnboardingModule } from "./modules/onboarding/onboarding.module.js";
import { PlatformModule } from "./modules/platform/platform.module.js";
import { ProcurementModule } from "./modules/procurement/procurement.module.js";
import { RolesModule } from "./modules/roles/roles.module.js";
import { ReportsModule } from "./modules/reports/reports.module.js";
import { SettingsModule } from "./modules/settings/settings.module.js";
import { ApiKeysModule } from "./modules/api-keys/api-keys.module.js";
import { SalesModule } from "./modules/sales/sales.module.js";
import { StockModule } from "./modules/stock/stock.module.js";
import { SuppliersModule } from "./modules/suppliers/suppliers.module.js";
import { SystemController } from "./modules/system/system.controller.js";
import { UsersModule } from "./modules/users/users.module.js";
import { WarehousesModule } from "./modules/warehouses/warehouses.module.js";

@Module({
  imports: [
    ScheduleModule.forRoot(),
    SettingsModule,
    NotificationsModule,
    AuthModule,
    UsersModule,
    RolesModule,
    CompanyModule,
    AuditModule,
    BackupsModule,
    DashboardModule,
    StockModule,
    SalesModule,
    ApiKeysModule,
    CustomersModule,
    CatalogueModule,
    SuppliersModule,
    WarehousesModule,
    ProcurementModule,
    FinanceModule,
    ReportsModule,
    DataImportModule,
    CodesModule,
    PlatformModule,
    OnboardingModule,
  ],
  controllers: [SystemController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: FeatureGuard },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
