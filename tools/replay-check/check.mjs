// Installs @albertoriorda95/trajectory-proto from the registry (not from the
// workspace) and checks that a message built with it survives a binary round trip.
import { create, fromBinary, toBinary } from '@bufbuild/protobuf';
import { LAUNCHES_ACCEPTED, LaunchAcceptedSchema } from '@albertoriorda95/trajectory-proto';

const message = create(LaunchAcceptedSchema, {});
const bytes = toBinary(LaunchAcceptedSchema, message);
fromBinary(LaunchAcceptedSchema, bytes);
console.log(`ok: ${LAUNCHES_ACCEPTED} round trip, ${bytes.length} bytes`);
