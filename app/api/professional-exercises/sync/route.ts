import { handleProfessionalSync } from "../../../../lib/professional-api.mjs";

export const dynamic = "force-dynamic";

function handle(request: Request) {
  return handleProfessionalSync(request, {
    dbPath: process.env.PROFESSIONAL_EXERCISE_DB_PATH,
    token: process.env.PROFESSIONAL_SYNC_TOKEN,
    owner: process.env.PROFESSIONAL_SYNC_OWNER,
  });
}

export const GET = handle;
export const POST = handle;
