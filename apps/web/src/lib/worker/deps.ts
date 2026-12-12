import "server-only";
import { appOrigin } from "@/lib/origin";
import { getProvider, utilityTemplateCostPaise } from "@/lib/whatsapp/provider";
import type { WorkerDeps } from "./run";
import { workerRpc } from "./rpc";

export async function workerDeps(): Promise<WorkerDeps> {
  return {
    rpc: workerRpc(),
    provider: getProvider(),
    appUrl: await appOrigin(),
    botNumberId: process.env.WHATSAPP_BOT_PHONE_NUMBER_ID || null,
    costPaise: utilityTemplateCostPaise(),
  };
}
