import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { getMyProfileGateState } from "@/lib/profile";

export function useProfileCompletedGate(): {
  signedIn: boolean;
  loading: boolean;
  profileCompleted: boolean;
} {
  const { user, loading: authLoading } = useAuth();
  const [profileCompleted, setProfileCompleted] = useState(true);
  const [gateLoading, setGateLoading] = useState(false);

  useEffect(() => {
    let active = true;
    if (!user) {
      setProfileCompleted(true);
      setGateLoading(false);
      return;
    }

    setGateLoading(true);
    getMyProfileGateState(user.id)
      .then((res) => {
        if (!active) return;
        setProfileCompleted(res ? res.profileCompleted : false);
      })
      .catch(() => {
        if (active) setProfileCompleted(false);
      })
      .finally(() => {
        if (active) setGateLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user]);

  return {
    signedIn: Boolean(user),
    loading: authLoading || gateLoading,
    profileCompleted,
  };
}
