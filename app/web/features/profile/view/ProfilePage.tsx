import Alert from "components/Alert";
import CenteredSpinner from "components/CenteredSpinner/CenteredSpinner";
import HtmlMeta from "components/HtmlMeta";
import { ProfileUserProvider } from "features/profile/hooks/useProfileUser";
import Overview from "features/profile/view/Overview";
import useCurrentUser from "features/userQueries/useCurrentUser";
import { useTranslation } from "i18n";
import { GLOBAL, PROFILE } from "i18n/namespaces";
import { useRouter } from "next/router";
import { routeToProfile, UserTab } from "routes";

import { ProfileLayout } from "./ProfileLayout";
import UserCard from "./UserCard";

export default function ProfilePage({ tab = "about" }: { tab?: UserTab }) {
  const { t } = useTranslation([GLOBAL, PROFILE]);
  const router = useRouter();

  const { data: user, error, isLoading } = useCurrentUser();

  return (
    <>
      <HtmlMeta title={t("global:nav.profile")} />
      {error && <Alert severity="error">{error}</Alert>}
      {isLoading ? (
        <CenteredSpinner />
      ) : user ? (
        <ProfileUserProvider user={user}>
          <ProfileLayout>
            <Overview tab={tab} />
            <UserCard
              tab={tab}
              onTabChange={(newTab) => {
                router.push(routeToProfile(newTab), undefined, {
                  scroll: false,
                });
              }}
            />
          </ProfileLayout>
        </ProfileUserProvider>
      ) : null}
    </>
  );
}
