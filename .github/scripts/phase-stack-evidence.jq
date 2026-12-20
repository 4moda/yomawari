# Pure checks for JSON from an exact native named DescribeStacks request.
def read_stack($name; $account; $role; $tags):
  select(type == "array" and length == 1) | .[0]
  | .Stacks as $stacks | select(.NextToken == null and ($stacks | type == "array" and length == 1))
  | $stacks[0] | select(.StackName == $name and .RoleARN == $role and
      (.StackStatus == "CREATE_COMPLETE" or .StackStatus == "UPDATE_COMPLETE"))
  | ("arn:aws:cloudformation:ap-northeast-1:" + $account + ":stack/" + $name + "/") as $prefix
  | select(.StackId | startswith($prefix) and
      (ltrimstr($prefix) | test("\\A[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\\z")))
  | (.Tags // []) as $actual | select(all($tags | to_entries[];
        . as $tag | [$actual[] | select(.Key == $tag.key) | .Value] == [$tag.value]));
def param($key): [.Parameters[]? | select(.ParameterKey == $key) | .ParameterValue] | select(length == 1) | .[0];
def output($key): [.Outputs[]? | select(.OutputKey == $key) | .OutputValue] | select(length == 1) | .[0];
def phase_tags($phase): { Owner: "eve", Service: "yomawari", Phase: $phase };
def release_tags: { Owner: "eve", Service: "yomawari" };
