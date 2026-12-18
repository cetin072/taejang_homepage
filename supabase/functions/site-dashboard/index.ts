import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {handler} from "./handler.mjs";

Deno.serve(handler(key => Deno.env.get(key)));
