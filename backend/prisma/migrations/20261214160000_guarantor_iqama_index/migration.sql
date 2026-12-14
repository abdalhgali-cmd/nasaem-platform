-- The seven-pilgrim limit is checked across an organization's open requests
-- by iqama number (umrah-guarantors.js checkGuarantorLoad). Additive index.
CREATE INDEX "UmrahGuarantor_organizationId_iqamaNumber_idx" ON "UmrahGuarantor"("organizationId", "iqamaNumber");
