UPDATE analysis_history
SET record_json = json_remove(record_json, '$.question')
WHERE json_valid(record_json)
  AND json_type(record_json, '$.question') IS NOT NULL;
