declare module "*.jsx" {
  import type { ReactNode } from "react";
  const Component: (props: Record<string, unknown>) => ReactNode;
  export default Component;
}
