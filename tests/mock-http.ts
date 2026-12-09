import { brightfold } from "../cli/src/test-utils/world.ts";

type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export type MockHttpResponse = {
  urlPattern: string;
  method: HttpMethod;
  status?: number;
  body: string;
};

type Principal =
  | { type: "User"; name: string; email: string }
  | { type: "ServiceAccount"; name: string; slug: string };

type Organization = {
  name: string;
  slug: string;
};

export function jsonMock(
  method: HttpMethod,
  urlPattern: string,
  body: unknown,
  status?: number,
): MockHttpResponse {
  return {
    urlPattern,
    method,
    ...(status === undefined ? {} : { status }),
    body: JSON.stringify(body),
  };
}

export function textMock(
  method: HttpMethod,
  urlPattern: string,
  body: string,
  status?: number,
): MockHttpResponse {
  return {
    urlPattern,
    method,
    ...(status === undefined ? {} : { status }),
    body,
  };
}

export function whoamiMock(
  principal: Principal = brightfold.user,
  organization: Organization = brightfold.organization,
): MockHttpResponse[] {
  return [jsonMock("GET", "/whoami", { principal, organization })];
}

export function catalogsMock({
  databaseEngine = "altertable",
  includeCreate = true,
}: {
  databaseEngine?: string;
  includeCreate?: boolean;
} = {}): MockHttpResponse[] {
  const database = { ...brightfold.warehouse, engine: databaseEngine };
  const connection = brightfold.appReplica;

  return [
    ...(includeCreate ? [jsonMock("POST", "/environments/production/databases", { database })] : []),
    jsonMock("GET", "/environments/production/databases", { databases: [database] }),
    jsonMock("GET", "/environments/production/connections", { connections: [connection] }),
  ];
}
