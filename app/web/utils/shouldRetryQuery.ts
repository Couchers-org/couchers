import { reactQueryRetries } from "appConstants";
import { StatusCode } from "grpc-web";
import isGrpcError from "service/utils/isGrpcError";

export default function shouldRetryQuery(failureCount: number, error: unknown) {
  if (isGrpcError(error) && error.code === StatusCode.RESOURCE_EXHAUSTED) {
    return false;
  }
  return failureCount < reactQueryRetries;
}
