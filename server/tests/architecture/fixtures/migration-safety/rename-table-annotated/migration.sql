-- rollback-safe: this is a pure rename, applied together with the view that keeps the old name readable.
ALTER TABLE "OldName" RENAME TO "NewName";
