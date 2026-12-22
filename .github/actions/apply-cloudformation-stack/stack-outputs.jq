# Select each requested Output exactly once, without returning other stack data.
def valid_output_keys:
  type == "array" and length == (unique | length) and
  all(.[]; type == "string" and test("\\A[A-Za-z][A-Za-z0-9]*\\z"));

def read_stack_outputs($keys):
  (.Outputs // []) as $outputs | select($outputs | type == "array") |
  [$keys[] as $key | {key: $key, values: [$outputs[] | select(.OutputKey == $key) | .OutputValue]}] |
  select(all(.[]; (.values | length) == 1 and (.values[0] | type) == "string")) |
  map({key, value: .values[0]}) | from_entries;

def read_optional_stack_outputs($keys):
  (.Outputs // []) as $outputs | select($outputs | type == "array") |
  [$keys[] as $key | {key: $key, values: [$outputs[] | select(.OutputKey == $key) | .OutputValue]}] |
  select(all(.[]; (.values | length) == 0 or ((.values | length) == 1 and (.values[0] | type) == "string"))) |
  map({key, value: (.values[0] // "")}) | from_entries;
