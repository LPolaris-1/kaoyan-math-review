import { getChatGPTUser } from "../../chatgpt-auth";
import { handleProfessionalUser } from "../../../lib/professional-api.mjs";

export const dynamic = "force-dynamic";

async function handle(request: Request) {
  const user = await getChatGPTUser();
  return handleProfessionalUser(request, { user, dbPath: process.env.PROFESSIONAL_EXERCISE_DB_PATH });
}

export const GET = handle;
export const POST = handle;
