import type { AuthSession } from "@yomawari/shared/auth";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Auth } from "../hooks/use-auth.hook";
import { AccountStatus } from "../molecules/account-status.component";
import { useLocationApi } from "../providers/location-api.provider";
import { AppShellTemplate } from "../templates/app-shell.template";

/** An opt-in local proof: none of the map, realtime, settings or Intel hooks mount here. */
export function AccountSwitchPilotPage({
  auth,
  session,
  generation,
}: {
  readonly auth: Auth;
  readonly session: AuthSession;
  readonly generation: number;
}) {
  const { t } = useTranslation();
  const [pending, setPending] = useState(false);
  const [logoutFailed, setLogoutFailed] = useState(false);

  return (
    <AppShellTemplate
      header={
        <>
          <h1>{t("auth.switchPilotTitle")}</h1>
          <AccountStatus
            state={auth.state}
            {...(auth.rosterApi ? { rosterApi: auth.rosterApi } : {})}
            switchPilot={{
              generation,
              onStarting: () => {
                setPending(true);
              },
            }}
            loggingOut={auth.loggingOut || pending}
            onLogOut={async () => {
              const ok = await auth.logOut();
              if (!ok) setLogoutFailed(true);
              return ok;
            }}
          />
        </>
      }
    >
      {logoutFailed && <p role="alert">{t("auth.logoutFailed")}</p>}
      {pending ? (
        <p role="status">{t("auth.switchLocationChecking")}</p>
      ) : (
        <SelectedLocation characterId={session.characterId} />
      )}
    </AppShellTemplate>
  );
}

function SelectedLocation({ characterId }: { readonly characterId: number }) {
  const { t } = useTranslation();
  const api = useLocationApi();
  const [system, setSystem] = useState<number | "failed" | null>(null);
  useEffect(() => {
    let current = true;
    void api.current(characterId).then(
      (result) => {
        if (current) setSystem(result.kind === "ok" ? result.value.systemId : "failed");
      },
      () => {
        if (current) setSystem("failed");
      },
    );
    return () => {
      current = false;
    };
  }, [api, characterId]);

  return (
    <p role="status">
      {system === null
        ? t("auth.switchLocationChecking")
        : system === "failed"
          ? t("auth.switchLocationUnavailable")
          : t("auth.switchLocation", { id: system })}
    </p>
  );
}
