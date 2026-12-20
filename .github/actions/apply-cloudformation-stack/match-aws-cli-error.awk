# Match one native AWS CLI diagnostic, including the older unprefixed format.
# CloudFormation callers supply the exact service message. Lambda's not-found
# APIs guarantee a code and operation, but do not specify message text.
{ sub(/\r$/, "") }
NR == 1 && $0 == "" { next }
{
  sub(/^aws: \[ERROR\]: /, "")
  prefix = "An error occurred (" code ") when calling the " operation " operation"
  if (index($0, prefix) != 1) exit 1
  detail = substr($0, length(prefix) + 1)
  sub(/^ \(reached max retries: 0\)/, "", detail)
  if (substr(detail, 1, 2) != ": ") exit 1
  actual = substr(detail, 3)
  if (actual !~ /[^[:space:]]/ || actual ~ /[[:cntrl:]]/ ||
      (message != "" && actual != message) || ++matched != 1) exit 1
}
END { if (matched != 1) exit 1 }
