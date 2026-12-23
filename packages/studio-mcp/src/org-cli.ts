import fs from "node:fs";
import {
  OrgHttpClient,
  getDefaultOrgCliConfigPath,
  loadOrgCliConfig,
  saveOrgCliConfig,
} from "./org-client.js";

export interface OrgCliIo {
  stdout?: (chunk: string) => void;
  stderr?: (chunk: string) => void;
  env?: Record<string, string | undefined>;
  orgClient?: OrgHttpClient;
  configPath?: string;
}

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
  multiFlags: Record<string, string[]>;
}

function parseArgs(tokens: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const multiFlags: Record<string, string[]> = {};

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (!tok.startsWith("--")) {
      positionals.push(tok);
      continue;
    }
    const eqIdx = tok.indexOf("=");
    const key = eqIdx !== -1 ? tok.slice(2, eqIdx) : tok.slice(2);
    if (!key) continue;

    if (eqIdx !== -1) {
      const val = tok.slice(eqIdx + 1);
      flags[key] = val;
      multiFlags[key] = [...(multiFlags[key] ?? []), val];
      continue;
    }
    const next = tokens[i + 1];
    if (next === undefined || next.startsWith("--")) {
      flags[key] = true;
      continue;
    }
    flags[key] = next;
    multiFlags[key] = [...(multiFlags[key] ?? []), next];
    i += 1;
  }
  return { positionals, flags, multiFlags };
}

function strFlag(parsed: ParsedArgs, key: string): string | undefined {
  const v = parsed.flags[key];
  return typeof v === "string" ? v : undefined;
}

function boolFlag(parsed: ParsedArgs, key: string): boolean {
  const v = parsed.flags[key];
  if (v === true) return true;
  if (typeof v === "string") {
    return v === "true" || v === "1";
  }
  return false;
}

function numFlag(parsed: ParsedArgs, key: string): number | undefined {
  const raw = strFlag(parsed, key);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Invalid number for --${key}: ${raw}`);
  }
  return n;
}

function readBodyText(parsed: ParsedArgs): string | undefined {
  const bodyFile = strFlag(parsed, "body-file");
  if (bodyFile) {
    return fs.readFileSync(bodyFile, "utf8");
  }
  return strFlag(parsed, "body");
}

export function getOrgCliUsage(): string {
  return [
    "用法: gs org <group> [action] [options]",
    "",
    "全局参数:",
    "  --server <url>      GameStudio 服务地址 (默认 STUDIO_SERVER_URL 或 http://127.0.0.1:3900)",
    "  --token <token>     用户会话令牌或 gsb_* 桥接令牌 (默认 STUDIO_BRIDGE_TOKEN / STUDIO_TOKEN)",
    "  --project <id>      默认项目 ID (默认 STUDIO_PROJECT_ID)",
    "",
    "子命令:",
    "  send --to @member --type question|handoff|status|chat|answer|report|escalation [--subject ...] [--body ... | --body-file <path>] [--item <id>]",
    "  reply --thread <id> --reply-to <msgId> --body <text>",
    "  inbox [--include-read] [--ack <deliveryId>]",
    "  members [list|studio|attach|detach]",
    "  items [list|add]",
    "  item [show|set|comment|claim|done]",
    "  persona [show|facts|update]",
    "  templates [list|show|export]",
    "  automations [list|create|pause|resume|trigger|delete]",
    "  channels [list|create|test|delete]",
    "  bridge [whoami|send|poll|ack|tokens list|tokens create|tokens revoke]",
    "  config [show|set]",
    "",
    "示例:",
    "  gs org send --project p-1 --to @qa --type question --subject \"Check PR\" --body \"Ready for blind review?\"",
    "  gs org bridge poll --project p-1",
    "",
  ].join("\n");
}

/** CLI-first `gs org` dispatcher outputting structured JSON for humans, agents, and Orca bridges. */
export async function runOrgCli(argv: string[], io: OrgCliIo = {}): Promise<number> {
  const writeOut = io.stdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeErr = io.stderr ?? ((chunk: string) => process.stderr.write(chunk));
  const env = io.env ?? process.env;
  const configPath = io.configPath ?? getDefaultOrgCliConfigPath();

  const parsed = parseArgs(argv);
  const group = parsed.positionals[0];
  const action = parsed.positionals[1];

  if (!group || group === "help" || boolFlag(parsed, "help") || argv.includes("-h")) {
    writeOut(getOrgCliUsage());
    return 0;
  }

  const client =
    io.orgClient ??
    new OrgHttpClient({
      serverUrl: strFlag(parsed, "server") ?? env.STUDIO_SERVER_URL,
      token:
        strFlag(parsed, "token") ??
        env.STUDIO_BRIDGE_TOKEN ??
        env.STUDIO_TOKEN,
      defaultProjectId: strFlag(parsed, "project") ?? env.STUDIO_PROJECT_ID,
      configPath,
    });

  const emitJson = (data: unknown) => {
    writeOut(`${JSON.stringify(data, null, 2)}\n`);
    return 0;
  };

  try {
    switch (group) {
      case "config": {
        if (action === "set") {
          const saved = saveOrgCliConfig(
            {
              serverUrl: strFlag(parsed, "server"),
              token: strFlag(parsed, "token"),
              projectId: strFlag(parsed, "project"),
            },
            configPath,
          );
          return emitJson({
            ok: true,
            configPath,
            config: {
              serverUrl: saved.serverUrl ?? null,
              hasToken: Boolean(saved.token),
              projectId: saved.projectId ?? null,
            },
          });
        }
        const cfg = loadOrgCliConfig(configPath);
        return emitJson({
          configPath,
          serverUrl: cfg.serverUrl ?? "http://127.0.0.1:3900",
          hasToken: Boolean(cfg.token),
          projectId: cfg.projectId ?? null,
        });
      }

      case "send": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        const to = parsed.multiFlags.to ?? [];
        const bodyMd = readBodyText(parsed);
        if (!bodyMd) throw new Error("Missing message body (--body or --body-file)");
        const res = await client.request("POST", "/api/org/bridge/send", {
          body: {
            projectId,
            to: to.length > 0 ? to : undefined,
            threadId: strFlag(parsed, "thread"),
            workItemId: strFlag(parsed, "item"),
            msgType: strFlag(parsed, "type") ?? "question",
            subject: strFlag(parsed, "subject") ?? "",
            bodyMd,
            replyToMessageId: strFlag(parsed, "reply-to"),
            idempotencyKey: strFlag(parsed, "idempotency-key"),
          },
        });
        return emitJson(res);
      }

      case "reply": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        const threadId = strFlag(parsed, "thread");
        const replyToMessageId = strFlag(parsed, "reply-to");
        const bodyMd = readBodyText(parsed);
        if (!threadId || !replyToMessageId || !bodyMd) {
          throw new Error("reply requires --thread, --reply-to, and --body/--body-file");
        }
        const res = await client.request("POST", "/api/org/bridge/send", {
          body: {
            projectId,
            threadId,
            replyToMessageId,
            msgType: strFlag(parsed, "type") ?? "answer",
            subject: strFlag(parsed, "subject") ?? "",
            bodyMd,
          },
        });
        return emitJson(res);
      }

      case "inbox": {
        const ackId = strFlag(parsed, "ack");
        if (ackId) {
          const res = await client.request("POST", "/api/org/bridge/ack", {
            body: {
              deliveryIds: [ackId],
              status: strFlag(parsed, "status") ?? "read",
            },
          });
          return emitJson(res);
        }
        const res = await client.request("GET", "/api/org/inbox", {
          query: { includeRead: boolFlag(parsed, "include-read") },
        });
        return emitJson(res);
      }

      case "members": {
        if (action === "studio") {
          const res = await client.request("GET", "/api/org/studio-members", {
            query: {
              sharedOnly: boolFlag(parsed, "shared-only"),
              q: strFlag(parsed, "q"),
            },
          });
          return emitJson(res);
        }
        if (action === "attach") {
          const projectId = client.resolveProjectId(strFlag(parsed, "project"));
          const memberId = strFlag(parsed, "member");
          if (!memberId) throw new Error("members attach requires --member <memberId>");
          const res = await client.request("POST", `/api/projects/${projectId}/org/members/attach`, {
            body: {
              memberId,
              orgRole: strFlag(parsed, "role") ?? "member",
              title: strFlag(parsed, "title") ?? "",
              reportsToMemberId: strFlag(parsed, "reports-to") ?? null,
            },
          });
          return emitJson(res);
        }
        if (action === "detach") {
          const projectId = client.resolveProjectId(strFlag(parsed, "project"));
          const memberId = strFlag(parsed, "member");
          if (!memberId) throw new Error("members detach requires --member <memberId>");
          const res = await client.request(
            "DELETE",
            `/api/projects/${projectId}/org/members/${memberId}/binding`,
          );
          return emitJson(res);
        }
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        const res = await client.request("GET", `/api/projects/${projectId}/org/members`);
        return emitJson(res);
      }

      case "items": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        if (action === "add") {
          const title = strFlag(parsed, "title");
          if (!title) throw new Error("items add requires --title <text>");
          const res = await client.request("POST", `/api/projects/${projectId}/work-items`, {
            body: {
              title,
              doneMeans: strFlag(parsed, "done-means") ?? "",
              descriptionMd: readBodyText(parsed) ?? "",
              itemType: strFlag(parsed, "type") ?? "task",
              priority: strFlag(parsed, "priority") ?? "p2",
              ownerMemberId: strFlag(parsed, "owner"),
              assigneeMemberId: strFlag(parsed, "assignee"),
            },
          });
          return emitJson(res);
        }
        const res = await client.request("GET", `/api/projects/${projectId}/work-items`, {
          query: {
            status: strFlag(parsed, "status"),
            q: strFlag(parsed, "q"),
          },
        });
        return emitJson(res);
      }

      case "item": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        const itemId = strFlag(parsed, "id") ?? parsed.positionals[2];
        if (!itemId) throw new Error("item command requires --id <itemId>");
        if (action === "show" || !action) {
          return emitJson(
            await client.request("GET", `/api/projects/${projectId}/work-items/${itemId}`),
          );
        }
        if (action === "comment") {
          const bodyMd = readBodyText(parsed);
          if (!bodyMd) throw new Error("item comment requires --body or --body-file");
          return emitJson(
            await client.request(
              "POST",
              `/api/projects/${projectId}/work-items/${itemId}/events`,
              { body: { bodyMd } },
            ),
          );
        }
        if (action === "claim") {
          const expectedVersion = numFlag(parsed, "expected-version") ?? 1;
          return emitJson(
            await client.request(
              "POST",
              `/api/projects/${projectId}/work-items/${itemId}/claim`,
              { body: { expectedVersion } },
            ),
          );
        }
        if (action === "done") {
          const expectedVersion = numFlag(parsed, "expected-version") ?? 1;
          return emitJson(
            await client.request(
              "POST",
              `/api/projects/${projectId}/work-items/${itemId}/transition`,
              {
                body: {
                  toStatus: "done",
                  expectedVersion,
                  reason: strFlag(parsed, "reason"),
                },
              },
            ),
          );
        }
        if (action === "set") {
          const expectedVersion = numFlag(parsed, "expected-version") ?? 1;
          const status = strFlag(parsed, "status");
          if (status) {
            return emitJson(
              await client.request(
                "POST",
                `/api/projects/${projectId}/work-items/${itemId}/transition`,
                {
                  body: {
                    toStatus: status,
                    expectedVersion,
                    waitingNote: strFlag(parsed, "note"),
                    reason: strFlag(parsed, "reason"),
                  },
                },
              ),
            );
          }
          return emitJson(
            await client.request("PATCH", `/api/projects/${projectId}/work-items/${itemId}`, {
              body: {
                expectedVersion,
                title: strFlag(parsed, "title"),
                doneMeans: strFlag(parsed, "done-means"),
                priority: strFlag(parsed, "priority"),
              },
            }),
          );
        }
        throw new Error(`Unknown item action '${action}'`);
      }

      case "persona": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        const memberId = strFlag(parsed, "member");
        if (!memberId) throw new Error("persona requires --member <memberId>");
        if (action === "facts") {
          return emitJson(
            await client.request(
              "GET",
              `/api/projects/${projectId}/members/${memberId}/memory/facts`,
            ),
          );
        }
        if (action === "update") {
          const charterMd = readBodyText(parsed);
          return emitJson(
            await client.request(
              "PATCH",
              `/api/projects/${projectId}/members/${memberId}/profile`,
              {
                body: {
                  charterMd,
                  changeReason: strFlag(parsed, "reason") ?? "Updated via gs org CLI",
                },
              },
            ),
          );
        }
        return emitJson(
          await client.request("GET", `/api/projects/${projectId}/members/${memberId}/profile`),
        );
      }

      case "templates": {
        if (action === "show" && strFlag(parsed, "id")) {
          return emitJson(
            await client.request("GET", `/api/member-templates/${strFlag(parsed, "id")}`),
          );
        }
        if (action === "export" && strFlag(parsed, "id")) {
          return emitJson(
            await client.request("GET", `/api/member-templates/${strFlag(parsed, "id")}/export`),
          );
        }
        return emitJson(
          await client.request("GET", "/api/member-templates", {
            query: { projectId: strFlag(parsed, "project") },
          }),
        );
      }

      case "automations": {
        const projectId = client.resolveProjectId(strFlag(parsed, "project"));
        if (action === "create") {
          const name = strFlag(parsed, "name");
          const memberId = strFlag(parsed, "member");
          const triggerKind = strFlag(parsed, "trigger") ?? "once";
          const actionKind = strFlag(parsed, "action") ?? "post_message";
          if (!name || !memberId) {
            throw new Error("automations create requires --name and --member");
          }
          const intervalMinutes = numFlag(parsed, "interval-minutes");
          const eventType = strFlag(parsed, "event");
          return emitJson(
            await client.request("POST", `/api/projects/${projectId}/org/automations`, {
              body: {
                memberId,
                name,
                triggerKind,
                triggerConfig: {
                  intervalMinutes,
                  eventTypes: eventType ? [eventType] : undefined,
                  ticketId: strFlag(parsed, "ticket"),
                  workItemId: strFlag(parsed, "item"),
                },
                actionKind,
                actionConfig: {
                  promptTemplate: readBodyText(parsed),
                  workItemId: strFlag(parsed, "item"),
                },
              },
            }),
          );
        }
        if (action === "pause" || action === "resume") {
          const id = strFlag(parsed, "id") ?? parsed.positionals[2];
          if (!id) throw new Error(`automations ${action} requires --id <automationId>`);
          return emitJson(
            await client.request("PATCH", `/api/projects/${projectId}/org/automations/${id}`, {
              body: { enabled: action === "resume" },
            }),
          );
        }
        if (action === "trigger") {
          const id = strFlag(parsed, "id") ?? parsed.positionals[2];
          if (!id) throw new Error("automations trigger requires --id <automationId>");
          return emitJson(
            await client.request(
              "POST",
              `/api/projects/${projectId}/org/automations/${id}/trigger`,
              { body: {} },
            ),
          );
        }
        if (action === "delete") {
          const id = strFlag(parsed, "id") ?? parsed.positionals[2];
          if (!id) throw new Error("automations delete requires --id <automationId>");
          return emitJson(
            await client.request("DELETE", `/api/projects/${projectId}/org/automations/${id}`),
          );
        }
        return emitJson(
          await client.request("GET", `/api/projects/${projectId}/org/automations`),
        );
      }

      case "channels": {
        if (action === "create") {
          const name = strFlag(parsed, "name");
          const channelKind = strFlag(parsed, "kind") ?? "generic_webhook";
          if (!name) throw new Error("channels create requires --name <name>");
          return emitJson(
            await client.request("POST", "/api/org/channels", {
              body: {
                projectId: strFlag(parsed, "project") ?? null,
                name,
                channelKind,
                direction: strFlag(parsed, "direction") ?? "both",
                endpointUrl: strFlag(parsed, "url") ?? null,
                secret: strFlag(parsed, "secret"),
                enabled: boolFlag(parsed, "enabled"),
              },
            }),
          );
        }
        if (action === "test") {
          const id = strFlag(parsed, "id") ?? parsed.positionals[2];
          if (!id) throw new Error("channels test requires --id <bindingId>");
          return emitJson(await client.request("POST", `/api/org/channels/${id}/test`, { body: {} }));
        }
        if (action === "delete") {
          const id = strFlag(parsed, "id") ?? parsed.positionals[2];
          if (!id) throw new Error("channels delete requires --id <bindingId>");
          return emitJson(await client.request("DELETE", `/api/org/channels/${id}`));
        }
        return emitJson(
          await client.request("GET", "/api/org/channels", {
            query: { projectId: strFlag(parsed, "project") },
          }),
        );
      }

      case "bridge": {
        if (action === "whoami") {
          return emitJson(await client.request("GET", "/api/org/bridge/whoami"));
        }
        if (action === "send") {
          const projectId = client.resolveProjectId(strFlag(parsed, "project"));
          const bodyMd = readBodyText(parsed);
          if (!bodyMd) throw new Error("bridge send requires --body or --body-file");
          return emitJson(
            await client.request("POST", "/api/org/bridge/send", {
              body: {
                projectId,
                to: parsed.multiFlags.to,
                msgType: strFlag(parsed, "type") ?? "question",
                subject: strFlag(parsed, "subject") ?? "",
                bodyMd,
                idempotencyKey: strFlag(parsed, "idempotency-key"),
              },
            }),
          );
        }
        if (action === "poll") {
          return emitJson(
            await client.request("GET", "/api/org/bridge/poll", {
              query: {
                projectId: strFlag(parsed, "project"),
                since: numFlag(parsed, "since"),
                limit: numFlag(parsed, "limit"),
                includeRead: boolFlag(parsed, "include-read"),
              },
            }),
          );
        }
        if (action === "ack") {
          const ids = parsed.multiFlags.id ?? (strFlag(parsed, "id") ? [strFlag(parsed, "id")!] : []);
          if (ids.length === 0) throw new Error("bridge ack requires --id <deliveryId>");
          return emitJson(
            await client.request("POST", "/api/org/bridge/ack", {
              body: {
                deliveryIds: ids,
                status: strFlag(parsed, "status") ?? "read",
              },
            }),
          );
        }
        if (action === "tokens") {
          const sub = parsed.positionals[2] ?? "list";
          if (sub === "create") {
            const name = strFlag(parsed, "name");
            if (!name) throw new Error("bridge tokens create requires --name <name>");
            const scopes = parsed.multiFlags.scope ?? ["org:read", "org:bridge"];
            return emitJson(
              await client.request("POST", "/api/org/bridge/tokens", {
                body: {
                  name,
                  projectId: strFlag(parsed, "project") ?? null,
                  scopes,
                  externalPeerId: strFlag(parsed, "peer") ?? null,
                },
              }),
            );
          }
          if (sub === "revoke") {
            const id = strFlag(parsed, "id") ?? parsed.positionals[3];
            if (!id) throw new Error("bridge tokens revoke requires --id <tokenId>");
            return emitJson(await client.request("DELETE", `/api/org/bridge/tokens/${id}`));
          }
          return emitJson(
            await client.request("GET", "/api/org/bridge/tokens", {
              query: { projectId: strFlag(parsed, "project") },
            }),
          );
        }
        throw new Error(`Unknown bridge action '${action ?? ""}'`);
      }

      default:
        writeErr(`Unknown org command '${group}'. Run 'gs org --help' for usage.\n`);
        return 1;
    }
  } catch (err) {
    writeErr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  }
}
