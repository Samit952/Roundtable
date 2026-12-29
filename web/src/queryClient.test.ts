import { onlineManager } from "@tanstack/react-query";
import { afterEach, describe, expect, it } from "vitest";
import { makeQueryClient } from "./queryClient.ts";

afterEach(() => onlineManager.setOnline(true));

describe("without internet", () => {
  it("still sends what you press and still loads", async () => {
    onlineManager.setOnline(false);
    const client = makeQueryClient();
    let stopped = 0;
    const press = client.getMutationCache().build(client, { mutationFn: async () => ++stopped });
    void press.execute(undefined);
    void client.fetchQuery({ queryKey: ["tasks", 1], queryFn: async () => "tasks" });
    await new Promise((r) => setTimeout(r, 20));
    expect(stopped).toBe(1);
    expect(client.getQueryData(["tasks", 1])).toBe("tasks");
  });
});
