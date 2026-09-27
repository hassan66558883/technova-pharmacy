-- Langues officielles : le français et l'arabe. L'anglais disparaît.
--
-- Les préférences déjà enregistrées en anglais reviennent au français ; les
-- contraintes n'admettent plus que 'fr' et 'ar'. Le libellé secondaire des
-- rôles devient le libellé arabe.

UPDATE "users" SET "language" = 'fr' WHERE "language" NOT IN ('fr', 'ar');
UPDATE "platform_users" SET "language" = 'fr' WHERE "language" NOT IN ('fr', 'ar');
UPDATE "tenants" SET "locale" = 'fr' WHERE "locale" NOT IN ('fr', 'ar');

ALTER TABLE "users" DROP CONSTRAINT "users_language_check";
ALTER TABLE "users" ADD CONSTRAINT "users_language_check" CHECK (language IN ('fr', 'ar'));
ALTER TABLE "platform_users" DROP CONSTRAINT "platform_users_language_check";
ALTER TABLE "platform_users" ADD CONSTRAINT "platform_users_language_check" CHECK (language IN ('fr', 'ar'));
ALTER TABLE "tenants" DROP CONSTRAINT "tenants_locale_check";
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_locale_check" CHECK (locale IN ('fr', 'ar'));

ALTER TABLE "roles" RENAME COLUMN "name_en" TO "name_ar";
UPDATE "roles" SET "name_ar" = CASE "code"
    WHEN 'TENANT_ADMIN' THEN 'مسؤول الصيدلية'
    WHEN 'MANAGER' THEN 'المدير'
    WHEN 'PHARMACIST' THEN 'صيدلي'
    WHEN 'CASHIER' THEN 'أمين الصندوق'
    WHEN 'STOREKEEPER' THEN 'أمين المخزن'
    WHEN 'ACCOUNTANT' THEN 'محاسب'
    ELSE NULL
END;
