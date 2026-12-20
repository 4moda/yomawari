/* Shared pure preflight, run before the write-once PUT and again before first creation. */
const {
  RELEASE_TAG: tag = "",
  RESERVED_TAG: reservedTag = "",
  EXPECTED_AWS_ACCOUNT_ID: account = "",
  READER_ROLE_ARN: reader = "",
  INFRA_ROLE_ARN: infra = "",
  FOUNDATION_ROLE_ARN: foundation = "",
  WEB_ORIGIN: origin = "",
  EVE_CLIENT_ID: client = "",
} = process.env;

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!tag || tag !== reservedTag) {
  fail("The dev Environment must reserve this exact fresh tag for first API creation.");
}
const rolePrefix = "arn:aws:iam::" + account + ":role/";
if (
  !/^[0-9]{12}(?![\s\S])/u.test(account) ||
  reader !== rolePrefix + "eve-yomawari-dev-release-deployer-role" ||
  infra !== rolePrefix + "eve-yomawari-dev-infra-deployer-role" ||
  !foundation.startsWith(rolePrefix) ||
  !/^[A-Za-z0-9_+=,.@-]+(?:\/[A-Za-z0-9_+=,.@-]+)*(?![\s\S])/u.test(
    foundation.slice(rolePrefix.length),
  )
) {
  fail(
    "Set the exact dev AWS account, release reader, infrastructure caller and foundation service role.",
  );
}
let parsed;
try {
  parsed = new URL(origin);
} catch {
  // Report only the generic public configuration error below.
}
if (
  !parsed ||
  parsed.protocol !== "https:" ||
  (origin !== parsed.origin && origin !== parsed.origin + "/") ||
  !client ||
  /[\s:\p{Cc}]/u.test(client)
) {
  fail("Set the public dev HTTPS web origin and EVE SSO client ID.");
}
