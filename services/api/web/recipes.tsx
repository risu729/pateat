import {
  identifierLeadsToPassword,
  passwordVariants,
  recipeHasRoute,
  recipeSlots,
  storedLayoutRecipe,
  storedLayouts,
  type DetailField,
  type LoginChooserRecipe,
  type LoginMarkerTarget,
  type LoginRecipe,
  type ManageLayoutSource,
  type ManageRecipe,
} from "@pateat/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { describeError, ManageApiError, type ManageClient } from "./api";
import { Button } from "./button";
import { formatTime } from "./devices";
import { Badge, ErrorNotice, KeyValues, Panel, ROW_CLASSES, RowList, RowMain } from "./ui";

export const RECIPES_QUERY_KEY = ["recipes"] as const;

export type ActiveRecipe = ManageRecipe & { change: { state: "active" } };

export function useRecipes(client: ManageClient) {
  return useQuery({ queryKey: RECIPES_QUERY_KEY, queryFn: () => client.recipes() });
}

export const isActive = (entry: ManageRecipe): entry is ActiveRecipe =>
  entry.change.state === "active";

type Step = LoginRecipe["steps"][number];

const describeTarget = (target: LoginMarkerTarget) =>
  [
    ...("within" in target ? (target.within ?? []) : []),
    {
      by: target.by === "label" && target.untied ? "untied label" : target.by,
      value: target.value,
    },
  ]
    .map(({ by, value }) => `${by} "${value}"`)
    .join(" > ");

/**
 * A `detail` handler's field: its input with the detail and format, or a value split over
 * several inputs with each part, its format or its digit group's length (ADR 0061).
 */
const describeDetailField = (field: DetailField) =>
  "parts" in field
    ? `${field.detail} split over ${field.parts
        .map(
          (part) =>
            `${describeTarget(part.target)} (${part.part}${part.format ? ` ${part.format}` : ""}${part.length ? `, ${part.length} digits` : ""})`,
        )
        .join(" + ")}`
    : `${describeTarget(field.target)} (${field.detail}${field.format ? ` ${field.format}` : ""})`;

/**
 * A slot name quoted and isolated, as a name taken from the page's text (ADR 0027) may hold
 * commas, brackets or right-to-left text, such as `会員番号 (ログインID)`.
 */
const slotName = (slot: string) => (
  <>
    "<bdi>{slot}</bdi>"
  </>
);
/** Entries joined by commas, each shown by `item`. */
const joined = <T,>(
  entries: readonly T[],
  key: (entry: T) => string,
  item: (entry: T) => ReactNode,
) =>
  entries.map((entry, index) => (
    <Fragment key={key(entry)}>
      {index > 0 ? ", " : null}
      {item(entry)}
    </Fragment>
  ));
const slotNames = (slots: readonly string[]) => joined(slots, (slot) => slot, slotName);

function describeStep(step: Step): ReactNode {
  switch (step.kind) {
    case "fill": {
      const fields = joined(
        step.fields,
        (field) => field.slot,
        (field) => (
          <>
            {slotName(field.slot)} into {describeTarget(field.target)}
          </>
        ),
      );
      const trigger = step.event ? ` on ${step.event}` : "";
      return (
        <>
          Fill {fields} ({step.effect}
          {trigger})
        </>
      );
    }
    case "click":
      return `Click ${describeTarget(step.target)} to ${step.purpose}`;
    case "wait":
      return `Wait up to ${step.timeoutMs} ms for ${describeTarget(step.target)} to be ${step.present ? "present" : "absent"}`;
    case "assert":
      return `Check that ${describeTarget(step.target)} is ${step.present ? "present" : "absent"}`;
  }
}

/** What one layout of a recipe does, as label and value pairs, and its steps. */
function recipeFacts(recipe: LoginRecipe | LoginChooserRecipe): {
  facts: [string, ReactNode][];
  variants: ReturnType<typeof passwordVariants>;
} {
  // A recipe that starts on a list of accounts (ADR 0028), which devices do not start yet.
  if ("chooser" in recipe) {
    const { chooser } = recipe;
    const branch = (route: LoginRecipe | undefined) =>
      route ? `${route.steps.length} steps from ${route.steps[0]!.path}` : "Not generated yet";
    return {
      facts: [
        [
          "Account list",
          `On ${chooser.path}, click the entry of the chosen item's account. Devices do not do this yet.`,
        ],
        ["Shown account", chooser.continue ? `Click ${describeTarget(chooser.continue)}` : "None"],
        ["Another account", chooser.other ? `Click ${describeTarget(chooser.other)}` : "None"],
        ["After an account", branch(chooser.afterAccount)],
        ["After another account", branch(chooser.afterOther)],
        [
          // The passkey button beside the list (ADR 0079), its own passkey-only route.
          "Passkey sign-in",
          chooser.passkey?.passkey
            ? `Click ${describeTarget(chooser.passkey.passkey.target)} for an account with a discoverable passkey; another account uses the list`
            : "None",
        ],
      ],
      variants: [],
    };
  }
  return {
    facts: [
      [
        "Page kind",
        // ADR 0035: only a sign-in layout runs (ADR 0060).
        recipe.pageKind === "sign-in"
          ? "Sign-in"
          : recipe.pageKind === "confirm"
            ? "Verification while signed in; devices never log in here"
            : "Unclear, handled as a verification; devices never log in here",
      ],
      // A passkey-only start page (ADR 0053) fills nothing and has no password route.
      recipe.passkeyOnly
        ? [
            "Passkey only",
            "Only an account with a discoverable passkey for the site signs in here; there is no password route",
          ]
        : ["Slots", slotNames(recipeSlots(recipe))],
      [
        "Signed-in markers",
        recipe.completion
          ? `${recipe.completion.map((marker) => describeTarget(marker.target)).join(", ")} on any page`
          : "Not learned yet; set from the page after the first sign-in",
      ],
      ["Rejection", recipe.rejection ? describeTarget(recipe.rejection) : "None"],
      [
        "Passkey sign-in",
        recipe.passkey
          ? `Click ${describeTarget(recipe.passkey.target)} on ${recipe.passkey.path} for an account with a discoverable passkey`
          : "None",
      ],
      [
        "Sent sign-in",
        recipe.sent
          ? `Type the username and click ${describeTarget(recipe.sent.target)} on ${recipe.sent.path} for an account with neither a password nor a passkey, which makes the site send a code or a sign-in link`
          : recipeHasRoute(recipe, "sent") && !identifierLeadsToPassword(recipe)
            ? "The steps above, for an account with neither a password nor a passkey: where the button leads is not known, and the next page is left to the person or to a handler"
            : "None",
      ],
      [
        "Handlers",
        recipe.handlers?.length
          ? recipe.handlers
              .map((handler) =>
                handler.kind === "totp" || handler.kind === "sent-code"
                  ? `${handler.kind === "totp" ? "totp" : `sent-code (${handler.channel})`} fills ${describeTarget(handler.field)}${handler.target ? ` and clicks ${describeTarget(handler.target)}` : " and lets the page submit it"} on ${handler.path}`
                  : handler.kind === "detail"
                    ? `detail fills one of ${handler.fields.map(describeDetailField).join(", ")} and clicks ${describeTarget(handler.target)} on ${handler.path}`
                    : handler.kind === "link"
                      ? `link waits for the sign-in link sent by email on ${handler.path} and opens it in the login's tab`
                      : `${handler.kind} clicks ${describeTarget(handler.target)} on ${handler.path}${handler.kind === "code-destination" && handler.field ? `, which has the site send the code for ${describeTarget(handler.field)}` : ""}`,
              )
              .join("; ")
          : "None",
      ],
      [
        "Code pages on other addresses",
        recipe.movedCodes?.length
          ? recipe.movedCodes
              .map(
                (code) =>
                  `Fill the authenticator app's code into ${describeTarget(code.field)}${code.target ? ` and click ${describeTarget(code.target)}` : " and let the page submit it"} on ${code.origin}${code.path}`,
              )
              .join("; ")
          : "None",
      ],
      ["Submissions", `At most ${recipe.maxSubmissions}`],
    ],
    // A password route with several identifier sets lists each with its own steps (ADR 0027);
    // a passkey-only recipe shows its one click.
    variants: recipe.passkeyOnly ? [{ slots: [], steps: recipe.steps }] : passwordVariants(recipe),
  };
}

const languageNames = { ja: "Japanese", en: "English" } as const;

/** Who made a layout's first page and when (ADR 0060), as the service recorded it. */
function firstPageSource(source: ManageLayoutSource | null | undefined): string {
  if (!source) return "Not recorded";
  const at = formatTime(source.createdAt);
  return source.model ? `${source.model}, ${at}` : `A device, ${at}`;
}

/** One layout's steps, each identifier set under its own heading when it has several. */
function LayoutSteps({ variants }: { variants: ReturnType<typeof passwordVariants> }) {
  return (
    <>
      {variants.map((variant, variantIndex) => (
        // Variants have no identity of their own; the executor tries them in this order.
        // oxlint-disable-next-line no-array-index-key
        <section key={variantIndex} className="space-y-2">
          {variants.length > 1 ? (
            <h4 className="text-sm font-semibold">
              Identifier set {variantIndex + 1} ({slotNames(variant.slots)})
            </h4>
          ) : null}
          <ol className="flex flex-col gap-2">
            {variant.steps.map((step, index) => (
              // Steps have no identity of their own; their order is the recipe.
              // oxlint-disable-next-line no-array-index-key
              <li key={index} className="flex items-start gap-2 text-sm">
                <Badge tone="muted">{index + 1}</Badge>
                <span className="[overflow-wrap:anywhere]">
                  <span className="text-ink-muted">{step.path}</span> {describeStep(step)}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </>
  );
}

/** Why a device blocked an entry recipe revision after pressing it (ADR 0031). */
const entryBlockReasons = {
  "left-site": "The page after the click was on another site.",
  "no-sign-in": "The page after the click showed no sign-in form.",
  "sign-up": "The page after the click was a sign-up form.",
} as const;

/**
 * A recipe's revision and each of its layouts (ADR 0060): its language, when it was
 * created and last used, what it does and its steps, with `remove` for its control.
 */
function RecipeDetails({
  entry,
  remove,
}: {
  entry: ActiveRecipe;
  remove: (target: RevokeTarget) => ReactNode;
}) {
  const { recipe, revision } = entry.change;
  const revisionFact: [string, ReactNode] = [
    "Revision",
    `${revision}, updated ${formatTime(entry.updatedAt)}`,
  ];
  const lastUses = new Map(entry.layouts.map((layout) => [layout.key, layout.lastUsedAt]));
  const firstPages = new Map(entry.layouts.map((layout) => [layout.key, layout.firstPage]));
  const layouts = storedLayouts(recipe);
  return (
    <>
      {"entry" in recipe ? (
        // A recipe with only a sign-in entry (ADR 0031). A revision a device found leads
        // nowhere is blocked for every device; revoking the recipe, or a newer revision of
        // it, ends the block.
        <KeyValues
          entries={[
            revisionFact,
            [
              "Sign-in entry",
              `Click ${describeTarget(recipe.entry.target)} on ${recipe.entry.path} to open the site's login page.`,
            ],
            ...(entry.change.entryBlock
              ? [
                  [
                    "Blocked",
                    `${entryBlockReasons[entry.change.entryBlock.reason]} Devices no longer click it; revoke the recipe to have its page generated again. Blocked ${formatTime(entry.change.entryBlock.blockedAt)}.`,
                  ] satisfies [string, ReactNode],
                ]
              : []),
          ]}
        />
      ) : "logout" in recipe ? (
        // A recipe that signs out for an account switch (ADR 0063); it has no layouts.
        <KeyValues
          entries={[
            revisionFact,
            [
              "Logout",
              recipe.logout.targets
                .map(
                  (target) =>
                    `Click ${describeTarget(target.target)} on ${target.path} (${target.purpose})`,
                )
                .join(", then "),
            ],
          ]}
        />
      ) : (
        <KeyValues entries={[revisionFact, ["Layouts", `${layouts.length}`]]} />
      )}
      {layouts.map((layout, index) => {
        const projected = storedLayoutRecipe(recipe, layout.key);
        // SSO entries (ADR 0085) are a layout family of their own, with no steps.
        const family = !projected && "sso" in recipe ? recipe.sso : undefined;
        const sso = family?.layouts.find((item) => item.key === layout.key);
        if (!projected && !sso) return null;
        const lastUsed = lastUses.get(layout.key);
        const firstPage = firstPages.get(layout.key);
        const common: [string, ReactNode][] = [
          ["Language", layout.language ? languageNames[layout.language] : "Not known"],
          ["Created", formatTime(layout.createdAt)],
          ["Last used", lastUsed ? formatTime(lastUsed) : "Not used yet"],
        ];
        const { facts, variants } = projected
          ? recipeFacts(projected)
          : { facts: [], variants: [] };
        return (
          <section
            key={layout.key}
            aria-labelledby={`layout-${recipe.id}-${layout.key}`}
            className="space-y-3 rounded-lg border border-border p-3"
          >
            <div className="flex flex-wrap items-center gap-3">
              <h4
                id={`layout-${recipe.id}-${layout.key}`}
                className="min-w-0 flex-1 text-sm font-semibold"
              >
                Layout {index + 1}
              </h4>
              {remove({ recipeId: recipe.id, revision, layout: layout.key })}
            </div>
            {family && sso ? (
              <KeyValues
                entries={[
                  ...common,
                  // New labels join a layout, so its record is of the call that last changed it.
                  ["SSO entries last changed by", firstPageSource(firstPage)],
                  [
                    "SSO entries",
                    `${sso.entries.length} on ${family.path}. Devices do not click them yet.`,
                  ],
                  ...sso.entries.map(({ label, target }): [string, ReactNode] => [
                    label,
                    `Click ${describeTarget(target)}`,
                  ]),
                ]}
              />
            ) : (
              projected && (
                <>
                  <KeyValues
                    entries={[
                      ...common,
                      // A chooser layout's first page is its list of accounts; a recipe may
                      // hold both kinds (ADR 0028).
                      [
                        "chooser" in projected ? "Account list made by" : "First page made by",
                        firstPageSource(firstPage),
                      ],
                      [
                        "Steps",
                        `${variants.reduce((sum, variant) => sum + variant.steps.length, 0)}`,
                      ],
                      ...facts,
                    ]}
                  />
                  <LayoutSteps variants={variants} />
                </>
              )
            )}
          </section>
        );
      })}
      <details>
        <summary className="flex min-h-9 cursor-pointer items-center text-sm font-semibold text-accent-ink">
          JSON<span className="sr-only"> of {recipe.id}</span>
        </summary>
        <pre className="overflow-x-auto rounded-lg bg-surface-sunken p-3 font-mono text-[13px]/5">
          {JSON.stringify(recipe, null, 2)}
        </pre>
      </details>
    </>
  );
}

/** A recipe, or one layout of it (ADR 0060), at the revision the owner saw. */
type RevokeTarget = { recipeId: string; revision: number; layout?: string };
/** The element ID part that tells a recipe's control from its layouts' controls. */
const controlId = ({ recipeId, layout }: RevokeTarget) =>
  layout === undefined ? recipeId : `${recipeId}-layout-${layout}`;
const describeTargetName = ({ recipeId, layout }: RevokeTarget) =>
  layout === undefined ? recipeId : `layout ${layout} of ${recipeId}`;

/**
 * Revocation of the recipes one list shows. Revocation cannot be undone here, so it
 * takes a second, explicit confirmation of the revision the owner saw when they asked.
 * `ids.heading` takes focus after a revocation and when the control the owner used is gone;
 * `ids.fallback` does when the heading is gone too.
 */
function useRecipeRevoke(
  client: ManageClient,
  announce: (message: string) => void,
  ids: { heading: string; error: string; fallback?: string },
) {
  const queryClient = useQueryClient();
  const recipes = useRecipes(client);
  const [confirming, setConfirming] = useState<RevokeTarget | null>(null);
  // The element to focus once the control the owner used has gone away.
  // A write's target waits for the refresh it starts, which may remove the recipe.
  const focusTarget = useRef<{ id: string; afterRefresh: boolean } | null>(null);
  const revoke = useMutation({
    mutationFn: (entry: RevokeTarget) =>
      entry.layout === undefined
        ? client.revokeRecipe(entry.recipeId, entry.revision)
        : client.revokeLayout(entry.recipeId, entry.layout, entry.revision),
    onMutate: () => announce(""),
    onSuccess: (result, entry) => {
      announce(
        entry.layout === undefined || result.change.state === "revoked"
          ? `${entry.recipeId} revoked`
          : `Layout ${entry.layout} of ${entry.recipeId} removed`,
      );
      // A removed layout's recipe stays, so its own Revoke control takes focus.
      focusTarget.current = {
        id:
          entry.layout === undefined || result.change.state === "revoked"
            ? ids.heading
            : `revoke-${entry.recipeId}`,
        afterRefresh: true,
      };
    },
    onError: (_error, entry) => {
      focusTarget.current = { id: `revoke-${controlId(entry)}`, afterRefresh: true };
    },
    onSettled: () => {
      setConfirming(null);
      // Not awaited: the controls come back as soon as the write is answered.
      void queryClient.invalidateQueries({ queryKey: RECIPES_QUERY_KEY });
    },
  });
  // Runs after every render: a control appears, or stops being disabled, only then. The heading
  // stands in for a control the refresh removed.
  useEffect(() => {
    const target = focusTarget.current;
    if (!target || revoke.isPending || (target.afterRefresh && recipes.isFetching)) return;
    (
      document.getElementById(target.id) ??
      document.getElementById(ids.heading) ??
      (ids.fallback ? document.getElementById(ids.fallback) : null)
    )?.focus();
    focusTarget.current = null;
  });

  /**
   * The Revoke button of one recipe, or the Remove button of one of its layouts (ADR
   * 0060), or its confirmation while the owner is asked.
   */
  function control(target: RevokeTarget) {
    const id = controlId(target);
    const layout = target.layout !== undefined;
    return confirming && controlId(confirming) === id ? (
      <div className="flex flex-wrap items-center gap-2">
        <span>
          {layout ? "Remove" : "Revoke"} {describeTargetName(confirming)}, revision{" "}
          {confirming.revision}?
        </span>
        <Button
          id={`confirm-${id}`}
          variant="danger"
          disabled={revoke.isPending}
          onClick={() => revoke.mutate(confirming)}
        >
          Confirm
        </Button>
        <Button
          variant="outline"
          disabled={revoke.isPending}
          onClick={() => {
            setConfirming(null);
            focusTarget.current = { id: `revoke-${id}`, afterRefresh: false };
          }}
        >
          Cancel
        </Button>
      </div>
    ) : (
      <Button
        variant={layout ? "outline" : "danger"}
        aria-label={layout ? `Remove ${describeTargetName(target)}` : `Revoke recipe ${id}`}
        id={`revoke-${id}`}
        disabled={revoke.isPending}
        onClick={() => {
          setConfirming({
            recipeId: target.recipeId,
            revision: target.revision,
            ...(layout ? { layout: target.layout } : {}),
          });
          focusTarget.current = { id: `confirm-${id}`, afterRefresh: false };
        }}
      >
        {layout ? "Remove layout" : "Revoke"}
      </Button>
    );
  }

  const error = revoke.isError ? (
    <ErrorNotice id={ids.error}>
      {revoke.error instanceof ManageApiError && revoke.error.code === "not_found"
        ? "That recipe no longer exists. The page now shows the current recipes."
        : describeError(revoke.error)}
    </ErrorNotice>
  ) : null;

  return { recipes, control, error };
}

/** One site's active recipes with their revocation. */
export function SiteRecipes({
  client,
  origin,
  announce,
  shownError,
}: {
  client: ManageClient;
  origin: string;
  announce: (message: string) => void;
  /** An error the page already shows, such as a signed-out owner's; it is not repeated. */
  shownError?: string | undefined;
}) {
  const { recipes, control, error } = useRecipeRevoke(client, announce, {
    heading: "recipes-heading",
    error: "recipes-error",
  });
  const active = (recipes.data?.recipes ?? [])
    .filter(isActive)
    .filter((entry) => entry.change.recipe.origin === origin);

  return (
    <Panel id="recipes-heading" title="Recipes">
      {error}
      {recipes.isPending ? (
        <output id="recipes-status" className="block">
          Loading recipes…
        </output>
      ) : recipes.isError && describeError(recipes.error) !== shownError ? (
        <ErrorNotice id="recipes-status">
          {recipes.data && "The list below could not be refreshed and may be out of date. "}
          {describeError(recipes.error)}
        </ErrorNotice>
      ) : null}
      {!recipes.data ? null : active.length === 0 ? (
        <p>No recipes</p>
      ) : (
        <ul id="recipes" className="divide-y divide-border">
          {active.map((entry) => (
            <li key={entry.change.recipeId} className="space-y-4 py-4 first:pt-0 last:pb-0">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="min-w-0 flex-1 font-mono font-[650] [overflow-wrap:anywhere]">
                  {entry.change.recipeId}
                </h3>
                {control(entry.change)}
              </div>
              <RecipeDetails entry={entry} remove={control} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * Active recipes whose stored document the service can no longer read. Devices already
 * drop them; they keep no readable origin, so they are listed apart from the sites, and
 * revoking one frees its place in the recipe limits.
 */
export function UnreadableRecipes({
  client,
  announce,
}: {
  client: ManageClient;
  announce: (message: string) => void;
}) {
  // A revoked recipe moves to Revoked recipes, whose heading takes focus once this list is gone.
  const { recipes, control, error } = useRecipeRevoke(client, announce, {
    heading: "unreadable-heading",
    error: "unreadable-error",
    fallback: "revoked-heading",
  });
  const unreadable = recipes.data?.unreadable ?? [];
  if (unreadable.length === 0 && !error) return null;
  return (
    <section aria-labelledby="unreadable-heading" className="space-y-4">
      <h2 id="unreadable-heading" tabIndex={-1} className="text-xl/7 font-[650] outline-none">
        Unreadable recipes
      </h2>
      {error}
      {unreadable.length > 0 && (
        <>
          <p>
            The service can no longer read these recipes, so devices do not use them. Revoke them to
            free their place.
          </p>
          <RowList id="unreadable-recipes">
            {unreadable.map((entry) => (
              <li key={entry.recipeId} className={ROW_CLASSES}>
                <RowMain
                  title={<span className="font-mono">{entry.recipeId}</span>}
                  sub={`Revision ${entry.revision}, updated ${formatTime(entry.updatedAt)}`}
                />
                {control(entry)}
              </li>
            ))}
          </RowList>
        </>
      )}
    </section>
  );
}

/** Revoked recipes keep no origin, so they are listed apart from the sites. */
export function RevokedRecipes({ recipes }: { recipes: ManageRecipe[] }) {
  const revoked = recipes.filter((entry) => entry.change.state === "revoked");
  return (
    <section aria-labelledby="revoked-heading" className="space-y-4">
      <h2 id="revoked-heading" tabIndex={-1} className="text-xl/7 font-[650] outline-none">
        Revoked recipes
      </h2>
      {revoked.length === 0 ? (
        <p>No revoked recipes</p>
      ) : (
        <RowList id="revoked-recipes">
          {revoked.map(({ change, updatedAt }) => (
            <li key={change.recipeId} className={ROW_CLASSES}>
              <RowMain
                title={<span className="font-mono">{change.recipeId}</span>}
                sub={`Revision ${change.revision}, revoked ${formatTime(updatedAt)}`}
              />
            </li>
          ))}
        </RowList>
      )}
    </section>
  );
}
