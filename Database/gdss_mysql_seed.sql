-- GDSS ELECTRE–Borda: data seed deterministik untuk skenario demo-v1.
-- Sumber data: data/demo.json.
-- Hanya untuk database yang belum memiliki skenario demo-v1; tidak menghapus data.

USE gdss_electre_borda;
SET NAMES utf8mb4;

START TRANSACTION;

INSERT INTO scenarios (id, name, data_kind, description)
VALUES
    ('demo-v1', CONVERT(0x50656D696C6968616E20706C6174666F726D20414920E280942073696D756C61736920616B6164656D696B USING utf8mb4), 'dummy',
     CONVERT(0x444154412044554D4D59202F2053494D554C41534920E280942064696275617420756E74756B2064656D6F6E737472617369206D65746F646520454C454354524520492064616E20426F7264613B2062756B616E2073757276656920617461752062656E63686D61726B20706C6174666F726D2041492E USING utf8mb4));

INSERT INTO alternatives (scenario_id, code, name, description) VALUES
    ('demo-v1', 'A1', 'ChatGPT', NULL),
    ('demo-v1', 'A2', 'Gemini', NULL),
    ('demo-v1', 'A3', 'Claude', NULL),
    ('demo-v1', 'A4', 'Perplexity', NULL);

INSERT INTO criteria (scenario_id, code, name, type, min_val, max_val, unit) VALUES
    ('demo-v1', 'C1', 'Ketepatan isi', 'benefit', 1.00, 5.00, 'skor'),
    ('demo-v1', 'C2', 'Relevansi respons', 'benefit', 1.00, 5.00, 'skor'),
    ('demo-v1', 'C3', 'Keterlacakan referensi', 'benefit', 1.00, 5.00, 'skor'),
    ('demo-v1', 'C4', 'Kemudahan penggunaan', 'benefit', 1.00, 5.00, 'skor'),
    ('demo-v1', 'C5', 'Kecukupan akses', 'benefit', 1.00, 5.00, 'skor'),
    ('demo-v1', 'C6', 'Waktu penyelesaian', 'cost', 1.00, 60.00, 'menit simulasi');

INSERT INTO admin_accounts (scenario_id, code, name, username, password_hash, role_label) VALUES
    ('demo-v1', 'ADMIN', 'Super Duper Admin', 'admin', 'scrypt$8dc91a34880b6a8d8ad786d1bd0c57f6$c6b0ca1fba2f0d011184bf70b8b76429535aefd1cdc64d56b20d934dd9a3802d69f10c44882e4dd3a4e228c91c52ece3aa84f196f6fcd60e446941c6d7976078', 'Super Duper Admin (Akses Penuh Sistem)');

INSERT INTO decision_makers (scenario_id, code, name, username, password_hash, role_label, is_highest, has_filled, is_confirmed) VALUES
    ('demo-v1', 'DM01', 'Penilai simulasi 01', 'dm01', 'scrypt$2e0f00f4dd5a2556e61a666cd0047a59$be84c29936f9089ffbc44042a00b28ea9dcb314b4edc56ce32a3ff8925fef2a122f4ef44d2696a8667c69ca07cd77f51bb69f5207fdc49611dda0fdbf550fefc', 'Dosen Pembimbing / Ketua Program Studi', 1, 0, 0),
    ('demo-v1', 'DM02', 'Penilai simulasi 02', 'dm02', 'scrypt$972bdd845b014351111dd484d24440cc$08aa8423411762210a72aa5248f5bed2ee0fa072abe77bb94e9da82ad974e2521a7cd201c8f395b3502352fd9f0e9df59b6fa47b5c69acb4b8c8aa229a742cec', 'Dosen Pengampu / Asisten Laboratorium', 0, 0, 0),
    ('demo-v1', 'DM03', 'Penilai simulasi 03', 'dm03', 'scrypt$e02f070af3bbbafe5c0694eb29092769$0ba78a6811d639b4f4596df42a2d83a62c00362fd257b2c17f9d1231a5017647da7da60ca4cd1ee6d0316397f68da55dbe32c79ef8e98319e439a5b9ed4fbbce', 'Perwakilan Mahasiswa', 0, 0, 0);

-- Bobot mentah per DM dan kriteria; trigger memastikan semua entitas satu skenario.
INSERT INTO criteria_weights (dm_id, criteria_id, weight)
SELECT dm.id, c.id, v.weight
FROM (
    SELECT 'DM01' AS dm_code, 'C1' AS criteria_code, 30.0000 AS weight
    UNION ALL SELECT 'DM01' AS dm_code, 'C2' AS criteria_code, 20.0000 AS weight
    UNION ALL SELECT 'DM01' AS dm_code, 'C3' AS criteria_code, 15.0000 AS weight
    UNION ALL SELECT 'DM01' AS dm_code, 'C4' AS criteria_code, 10.0000 AS weight
    UNION ALL SELECT 'DM01' AS dm_code, 'C5' AS criteria_code, 10.0000 AS weight
    UNION ALL SELECT 'DM01' AS dm_code, 'C6' AS criteria_code, 15.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C1' AS criteria_code, 25.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C2' AS criteria_code, 20.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C3' AS criteria_code, 25.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C4' AS criteria_code, 10.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C5' AS criteria_code, 10.0000 AS weight
    UNION ALL SELECT 'DM02' AS dm_code, 'C6' AS criteria_code, 10.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C1' AS criteria_code, 20.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C2' AS criteria_code, 15.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C3' AS criteria_code, 15.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C4' AS criteria_code, 20.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C5' AS criteria_code, 20.0000 AS weight
    UNION ALL SELECT 'DM03' AS dm_code, 'C6' AS criteria_code, 10.0000 AS weight
) AS v
JOIN decision_makers AS dm ON dm.code = v.dm_code AND dm.scenario_id = 'demo-v1'
JOIN criteria AS c ON c.code = v.criteria_code AND c.scenario_id = 'demo-v1';

-- Matriks keputusan awal X: alternatif × kriteria untuk tiap DM.
INSERT INTO alternative_evaluations (dm_id, alternative_id, criteria_id, score)
SELECT dm.id, a.id, c.id, v.score
FROM (
    SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C1' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C3' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C4' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A1' AS alternative_code, 'C6' AS criteria_code, 12.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C3' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C5' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A2' AS alternative_code, 'C6' AS criteria_code, 10.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C1' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C2' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C3' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C5' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A3' AS alternative_code, 'C6' AS criteria_code, 14.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C3' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM01' AS dm_code, 'A4' AS alternative_code, 'C6' AS criteria_code, 11.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C2' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C3' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C4' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A1' AS alternative_code, 'C6' AS criteria_code, 13.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C3' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C5' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A2' AS alternative_code, 'C6' AS criteria_code, 10.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C1' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C2' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C3' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C5' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A3' AS alternative_code, 'C6' AS criteria_code, 15.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C3' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM02' AS dm_code, 'A4' AS alternative_code, 'C6' AS criteria_code, 9.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C1' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C3' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C4' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A1' AS alternative_code, 'C6' AS criteria_code, 11.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C3' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C4' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C5' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A2' AS alternative_code, 'C6' AS criteria_code, 9.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C1' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C2' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C3' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C5' AS criteria_code, 3.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A3' AS alternative_code, 'C6' AS criteria_code, 13.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C1' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C2' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C3' AS criteria_code, 5.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C4' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C5' AS criteria_code, 4.0000 AS score
    UNION ALL SELECT 'DM03' AS dm_code, 'A4' AS alternative_code, 'C6' AS criteria_code, 10.0000 AS score
) AS v
JOIN decision_makers AS dm ON dm.code = v.dm_code AND dm.scenario_id = 'demo-v1'
JOIN alternatives AS a ON a.code = v.alternative_code AND a.scenario_id = 'demo-v1'
JOIN criteria AS c ON c.code = v.criteria_code AND c.scenario_id = 'demo-v1';

COMMIT;
