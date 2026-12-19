import { Empty } from "google-protobuf/google/protobuf/empty_pb";

import client from "./client";

export async function getYearRecap() {
  return (await client.account.getYearRecap(new Empty())).toObject();
}
