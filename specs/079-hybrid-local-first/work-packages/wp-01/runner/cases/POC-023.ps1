# POC-023 · A local backup is feasible: dump, restore into a scratch database, compare
function Invoke-Wp01Case {
    param($Ctx)
    $fixture = New-PaidInvoiceFixture $Ctx 'POC-023'
    $dumpName = 'wp01-backup.sql'
    $dump = Invoke-Compose $Ctx @('exec','-T','postgres','pg_dump','-U','clinic_proof','-d','clinic_proof','--no-owner','--no-privileges','-f',"/tmp/$dumpName") -AllowFailure
    Save-Artifact $Ctx 'POC-023' 'dump.json' @{ exit = $dump.ExitCode; output = $dump.Output }

    $tables = Invoke-Compose $Ctx @('exec','-T','postgres','psql','-U','clinic_proof','-d','clinic_proof','-tAc',"select count(*) from pg_tables where schemaname='public'") -AllowFailure
    $sourceTables = ($tables.Output -split "`n" | Where-Object { $_.Trim() -match '^\d+$' } | Select-Object -First 1)
    Save-Artifact $Ctx 'POC-023' 'source-tables.json' @{ exit = $tables.ExitCode; output = $tables.Output }

    $create = Invoke-Compose $Ctx @('exec','-T','postgres','psql','-U','clinic_proof','-d','postgres','-c','drop database if exists proof_restore; create database proof_restore;') -AllowFailure
    $restore = Invoke-Compose $Ctx @('exec','-T','postgres','psql','-U','clinic_proof','-d','proof_restore','-v','ON_ERROR_STOP=1','-f',"/tmp/$dumpName") -AllowFailure
    Save-Artifact $Ctx 'POC-023' 'restore.json' @{ create_exit = $create.ExitCode; create = $create.Output; restore_exit = $restore.ExitCode; restore = $restore.Output }

    $restored = Invoke-Compose $Ctx @('exec','-T','postgres','psql','-U','clinic_proof','-d','proof_restore','-tAc',"select count(*) from pg_tables where schemaname='public'") -AllowFailure
    $restoredTables = ($restored.Output -split "`n" | Where-Object { $_.Trim() -match '^\d+$' } | Select-Object -First 1)
    $patientCount = Invoke-Compose $Ctx @('exec','-T','postgres','psql','-U','clinic_proof','-d','proof_restore','-tAc','select count(*) from "Patient"') -AllowFailure
    Save-Artifact $Ctx 'POC-023' 'restored.json' @{ tables_exit = $restored.ExitCode; tables = $restored.Output; patient_count_exit = $patientCount.ExitCode; patient_count = $patientCount.Output }

    $assertions = @(
        (New-Assertion 'pg_dump writes a backup file' ($dump.ExitCode -eq 0) 0 $dump.ExitCode),
        (New-Assertion 'the scratch database restores without an error' ($restore.ExitCode -eq 0) 0 $restore.ExitCode),
        (New-Assertion 'the restored database has the same number of tables' ($sourceTables -and $restoredTables -and $sourceTables.Trim() -eq $restoredTables.Trim()) $sourceTables $restoredTables),
        (New-Assertion 'the restored database carries the clinic rows' ($patientCount.ExitCode -eq 0 -and $patientCount.Output -match '\d' -and [int]($patientCount.Output.Trim() -split "`n" | Select-Object -First 1) -gt 0) 'at least one patient' $patientCount.Output.Trim())
    )
    return New-CaseResult -Id 'POC-023' -Status 'pass' -Assertions $assertions -Facts @{ invoice_id = $fixture.InvoiceId; source_tables = $sourceTables; restored_tables = $restoredTables }
}
