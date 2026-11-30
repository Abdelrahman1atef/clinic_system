-- Fill missing Arabic names for the existing built-in dental service defaults.
-- Preserve every clinic-provided Arabic label and all pricing, clinical and category values.
UPDATE "services" SET "name_ar" = 'استشارة', "updated_at" = NOW()
WHERE "name" = 'Consultation' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'تنظيف الأسنان (إزالة الجير)', "updated_at" = NOW()
WHERE "name" = 'Dental cleaning (scaling)' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'حشوة كومبوزيت', "updated_at" = NOW()
WHERE "name" = 'Composite filling' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'علاج قناة الجذر للأسنان الأمامية', "updated_at" = NOW()
WHERE "name" = 'Root canal treatment (anterior)' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'علاج قناة الجذر للضرس', "updated_at" = NOW()
WHERE "name" = 'Root canal treatment (molar)' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'خلع سن بسيط', "updated_at" = NOW()
WHERE "name" = 'Tooth extraction (simple)' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'خلع جراحي', "updated_at" = NOW()
WHERE "name" = 'Surgical extraction' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'أشعة حول ذروية', "updated_at" = NOW()
WHERE "name" = 'Periapical X-ray' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'تاج خزفي', "updated_at" = NOW()
WHERE "name" = 'Porcelain crown' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'وحدة جسر سني', "updated_at" = NOW()
WHERE "name" = 'Bridge unit' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'زراعة سن', "updated_at" = NOW()
WHERE "name" = 'Dental implant' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'سد الشقوق السنية', "updated_at" = NOW()
WHERE "name" = 'Fissure sealant' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'تحضير التاج', "updated_at" = NOW()
WHERE "name" = 'Crown preparation' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'ضماد دوائي لقناة الجذر', "updated_at" = NOW()
WHERE "name" = 'Medicated root canal dressing' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'حشو قناة الجذر (غير مكتمل)', "updated_at" = NOW()
WHERE "name" = 'Root filling (incomplete)' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'استئصال ذروة الجذر', "updated_at" = NOW()
WHERE "name" = 'Apicoectomy' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'طقم أسنان جزئي متحرك', "updated_at" = NOW()
WHERE "name" = 'Removable partial denture' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'طقم أسنان كامل متحرك', "updated_at" = NOW()
WHERE "name" = 'Removable full denture' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'دعامة التئام', "updated_at" = NOW()
WHERE "name" = 'Healing abutment' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'ملحق لوكيتر', "updated_at" = NOW()
WHERE "name" = 'Locator attachment' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'ملحق قضيب', "updated_at" = NOW()
WHERE "name" = 'Bar attachment' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'طقم أسنان فوقي متحرك مثبت بلوكيتر', "updated_at" = NOW()
WHERE "name" = 'Locator-retained overdenture' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
UPDATE "services" SET "name_ar" = 'طقم أسنان فوقي متحرك مثبت بقضيب', "updated_at" = NOW()
WHERE "name" = 'Bar-retained overdenture' AND ("name_ar" IS NULL OR BTRIM("name_ar") = '');
