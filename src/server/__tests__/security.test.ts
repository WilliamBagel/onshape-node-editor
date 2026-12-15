import { describe, expect, it, vi, afterEach } from "vitest";
import { InvalidBaseUrlError } from "../security";
import {
  corsHeadersFor,
  fetchWithTimeout,
  getCanonicalBaseUrl,
  getValidatedClientUrl,
  InvalidClientUrlError,
  getMaxBodyBytes,
  getUpstreamTimeoutMs,
  isAllowedOrigin,
  isAllowedRedirectOnshapeUri,
  isPrivateOrReservedIp,
  parseOnshapeBase,
} from "../security";

describe("parseOnshapeBase (#38)", () => {
  it("accepts the allowlisted https hosts", () => {
    expect(parseOnshapeBase("https://cad.onshape.com")?.hostname).toBe("cad.onshape.com");
    expect(parseOnshapeBase("https://api.onshape.com")?.hostname).toBe("api.onshape.com");
  });
  it("rejects http, userinfo, ports, non-allowlisted hosts", () => {
    expect(parseOnshapeBase("http://cad.onshape.com")).toBeNull();
    expect(parseOnshapeBase("https://user@cad.onshape.com")).toBeNull();
    expect(parseOnshapeBase("https://cad.onshape.com:8443")).toBeNull();
    expect(parseOnshapeBase("https://evil.example.com")).toBeNull();
    expect(parseOnshapeBase("https://169.254.169.254")).toBeNull();
    expect(parseOnshapeBase("not a url")).toBeNull();
  });
  it("rejects the empty default-less cases", () => {
    expect(parseOnshapeBase("")).toBeNull();
    expect(parseOnshapeBase(undefined)).toBeNull();
  });
});

describe("isPrivateOrReservedIp (#38)", () => {
  it("flags loopback, private, link-local and multicast", () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "172.16.0.1", "172.31.255.255", "192.168.1.1",
      "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "::",
      "fe80::1", "fd00::1", "ff02::1"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });
  it("allows public addresses", () => {
    for (const ip of ["93.184.216.34", "8.8.8.8", "2606:4700:4700::1111"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });
});

describe("CORS (#45)", () => {
  afterEach(() => { delete process.env.ALLOWED_ORIGIN; });
  it("echoes only the allowed origin", () => {
    expect(corsHeadersFor("https://williambagel.github.io")["Access-Control-Allow-Origin"])
      .toBe("https://williambagel.github.io");
    expect(corsHeadersFor("https://evil.example")).toEqual({});
    expect(corsHeadersFor(undefined)).toEqual({});
  });
  it("honours extra configured origins", () => {
    process.env.ALLOWED_ORIGIN = "https://app.example.com";
    expect(isAllowedOrigin("https://app.example.com")).toBe(true);
    expect(isAllowedOrigin("https://app.example.com/path")).toBe(false);
  });
  it("always allows the server's own host (panel served from this origin)", () => {
    process.env.WEBSITE_HOSTNAME = "onshape-node-editor-web.azurewebsites.net";
    try {
      expect(isAllowedOrigin("https://onshape-node-editor-web.azurewebsites.net")).toBe(true);
    } finally {
      delete process.env.WEBSITE_HOSTNAME;
    }
  });
});

describe("limits (#39)", () => {
  afterEach(() => { delete process.env.MAX_BODY_BYTES; delete process.env.UPSTREAM_TIMEOUT_MS; });
  it("defaults body cap to 2 MB and timeout to 8000", () => {
    expect(getMaxBodyBytes()).toBe(2 * 1024 * 1024);
    expect(getUpstreamTimeoutMs()).toBe(8000);
  });
  it("clamps configured values into policy range", () => {
    process.env.MAX_BODY_BYTES = "100";
    expect(getMaxBodyBytes()).toBe(1 * 1024 * 1024);
    process.env.MAX_BODY_BYTES = "99999999";
    expect(getMaxBodyBytes()).toBe(5 * 1024 * 1024);
    process.env.UPSTREAM_TIMEOUT_MS = "20000";
    expect(getUpstreamTimeoutMs()).toBe(20000);
  });
  it("fetchWithTimeout aborts a hung upstream", async () => {
    const hanging = (_url: string, opts: any) =>
      new Promise((_res, rej) => { opts.signal.addEventListener("abort", () => rej(new Error("aborted"))); });
    await expect(fetchWithTimeout(hanging as any, "https://example.com", {}, 50)).rejects.toThrow();
  });
});

describe("oauth redirect validation (#51)", () => {
  it("allows https Onshape hosts only", () => {
    expect(isAllowedRedirectOnshapeUri("https://cad.onshape.com/workspace/xyz")).toBe(true);
    expect(isAllowedRedirectOnshapeUri("https://evil.example.com")).toBe(false);
    expect(isAllowedRedirectOnshapeUri("http://cad.onshape.com")).toBe(false);
    expect(isAllowedRedirectOnshapeUri("https://cad.onshape.com@evil.example")).toBe(false);
  });
  it("canonical base URL prefers config over Host", () => {
    delete process.env.SERVER_BASE_URL;
    expect(getCanonicalBaseUrl()).toBeNull();
    process.env.SERVER_BASE_URL = "https://myapp.azurewebsites.net/";
    expect(getCanonicalBaseUrl()).toBe("https://myapp.azurewebsites.net");
    delete process.env.SERVER_BASE_URL;
  });
  it("validated CLIENT_URL (#96): https endpoint passes with path preserved", () => {
    delete process.env.CLIENT_URL;
    expect(getValidatedClientUrl()).toBeNull();
    process.env.CLIENT_URL = "https://cad.onshape.com/api/v10/oauth/token";
    expect(getValidatedClientUrl()).toBe("https://cad.onshape.com/api/v10/oauth/token");
    process.env.CLIENT_URL = "http://localhost:7071/api/token";
    expect(getValidatedClientUrl()).toBe("http://localhost:7071/api/token");
    delete process.env.CLIENT_URL;
  });
  it("validated CLIENT_URL (#96): http-public, userinfo, and garbage throw", () => {
    process.env.CLIENT_URL = "http://evil.example.com/token";
    expect(() => getValidatedClientUrl()).toThrow(InvalidClientUrlError);
    process.env.CLIENT_URL = "https://user:pass@cad.onshape.com/token";
    expect(() => getValidatedClientUrl()).toThrow(InvalidClientUrlError);
    process.env.CLIENT_URL = "not a url";
    expect(() => getValidatedClientUrl()).toThrow(InvalidClientUrlError);
    delete process.env.CLIENT_URL;
  });
  it("encodeURIComponent keeps a break-out value inside one parameter", () => {
    const raw = "https://cad.onshape.com/workspace/xyz&client_id=evil#frag";
    const outer = new URL("https://oauth.onshape.com/oauth/authorize");
    outer.searchParams.set("redirect_uri", `https://app/oauthsignin?redirectOnshapeUri=${encodeURIComponent(raw)}`);
    expect(outer.searchParams.get("redirect_uri")).toContain(`redirectOnshapeUri=${encodeURIComponent(raw)}`);
    expect(outer.searchParams.get("client_id")).toBeNull();
  });
  it("stays buildable with vi mock available", () => { // placeholder to keep import used
    expect(vi).toBeDefined();
  });
});

describe("isPrivateOrReservedIp extended ranges (#80)", () => {
  it("flags TEST-NET / docs ranges", () => {
    for (const ip of ["192.0.2.1", "198.51.100.1", "203.0.113.1", "192.0.0.1"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });
  it("flags documentation and site-local IPv6", () => {
    for (const ip of ["2001:db8::1", "fec0::1"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });
  it("flags NAT64 / 6to4 embedding private IPv4", () => {
    // 64:ff9b::a9fe:a9fe == 169.254.169.254, 2002:7f00:1:: == 127.0.0.1
    for (const ip of ["64:ff9b::a9fe:a9fe", "64:ff9b:1::a9fe:a9fe", "2002:7f00:1::1"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(true);
    }
  });
  it("allows NAT64 / 6to4 embedding public IPv4", () => {
    // 64:ff9b::5db8:d822 == 93.184.216.34, 2002:5db8:d822:: == same
    for (const ip of ["64:ff9b::5db8:d822", "2002:5db8:d822::1"]) {
      expect(isPrivateOrReservedIp(ip), ip).toBe(false);
    }
  });
});

describe("getCanonicalBaseUrl fail-fast (#80)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    delete process.env.SERVER_BASE_URL;
    delete process.env.CANONICAL_BASE_URL;
    Object.assign(process.env, saved);
  });
  it("returns null when unset, origin when valid https", () => {
    delete process.env.SERVER_BASE_URL;
    delete process.env.CANONICAL_BASE_URL;
    expect(getCanonicalBaseUrl()).toBeNull();
    process.env.SERVER_BASE_URL = "https://app.example.com/some/path";
    expect(getCanonicalBaseUrl()).toBe("https://app.example.com");
  });
  it("throws on invalid / http off-loopback / userinfo values", () => {
    for (const bad of ["not a url", "http://app.example.com", "https://user@app.example.com", "ftp://app.example.com"]) {
      process.env.SERVER_BASE_URL = bad;
      expect(() => getCanonicalBaseUrl(), bad).toThrow();
    }
  });
  it("allows http loopback for local development", () => {
    process.env.SERVER_BASE_URL = "http://localhost:3000";
    expect(getCanonicalBaseUrl()).toBe("http://localhost:3000");
  });
});
