import { QueryClient } from "@tanstack/react-query";
import { RpcError, StatusCode } from "grpc-web";

import shouldRetryQuery from "./shouldRetryQuery";

describe("shouldRetryQuery", () => {
  const callsMade = async (error: Error) => {
    const queryFn = jest.fn().mockRejectedValue(error);
    const client = new QueryClient();
    await expect(
      client.fetchQuery({ queryKey: ["test"], queryFn, retry: shouldRetryQuery, retryDelay: 0 }),
    ).rejects.toBe(error);
    client.clear();
    return queryFn.mock.calls.length;
  };

  it("does not retry when rate limited", async () => {
    expect(await callsMade(new RpcError(StatusCode.RESOURCE_EXHAUSTED, "Too many requests", {}))).toBe(1);
  });

  it("retries other gRPC errors once", async () => {
    expect(await callsMade(new RpcError(StatusCode.UNAVAILABLE, "Unavailable", {}))).toBe(2);
  });

  it("retries non-gRPC errors once", async () => {
    expect(await callsMade(new Error("Something broke"))).toBe(2);
  });
});
