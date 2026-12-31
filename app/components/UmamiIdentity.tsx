"use client";

import { useEffect } from "react";
import { useAuth } from "@/lib/use-auth";

export function UmamiIdentity() {
  const { user } = useAuth();

  useEffect(() => {
    if (user && window.umami && window.umami.identify) {
      // 自部署统计仅用站内编号关联会话，不传昵称和用户名。
      window.umami.identify({
        id: String(user.id),
      });
    }
  }, [user]);

  return null;
}
