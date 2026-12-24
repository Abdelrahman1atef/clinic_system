-- Owner decision 2026-12-24 (the dental catalogue's overlaps): the two sedation levels are one clinical choice per visit, so
-- both stay billable and a visit takes one of them. The rule is carried by the service itself: services that share a group
-- cannot both appear on one visit's bill. It is data, not a list of codes in the invoice code, so a clinic that bills two of
-- them together changes the service (PATCH/PUT /services/:id) instead of waiting for a release.
--
-- Additive only: the column arrives empty, and no group means no rule, so no existing price list changes behaviour until a
-- group is set. The catalogue's two sedation entries get theirs from the seeder (service.service.ts), which fills the group
-- on a row that has none and never replaces a clinic's own.
ALTER TABLE "services" ADD COLUMN "exclusive_group" VARCHAR(30);
