package com.vebosso.network;

import java.io.IOException;
import java.net.*;
import java.util.*;
import java.util.concurrent.atomic.AtomicInteger;
import javax.net.ssl.SSLHandshakeException;
import okhttp3.*;

// Offline JVM regression checks. Run with assertions enabled (-ea) and OkHttp 4 on the classpath.
public class RouteFallbackTest {
  public static void main(String[] args) throws Exception {
    String host = "example.supabase.co";
    InetAddress v4 = InetAddress.getByName("192.0.2.5");
    InetAddress v6 = InetAddress.getByName("2001:db8::1");
    AtomicInteger alternate = new AtomicInteger();
    RouteFallback routes = new RouteFallback(h -> Arrays.asList(v6,v4), h -> {
      alternate.incrementAndGet();
      return Collections.singletonList(v4);
    });
    Request login = new Request.Builder().url("https://" + host + "/auth/v1/token")
        .post(RequestBody.create("test", null)).build();
    for (int code : new int[]{200,401,429,500}) {
      OkHttpClient client = routes.install(new OkHttpClient.Builder()).addInterceptor(c -> {
        assert routes.lookup(host).equals(Arrays.asList(v6,v4));
        return reply(c,code);
      }).build();
      try (Response r = client.newCall(login).execute()) { assert r.code() == code; }
      assert alternate.get() == 0;
    }
    // Simulate the network interceptor running just before a request is sent.
    OkHttpClient.Builder sent = routes.install(new OkHttpClient.Builder());
    sent.addInterceptor(c -> {
      routes.lookup(host);
      return sent.networkInterceptors().get(0).intercept(c);
    }).addInterceptor(c -> { throw new SocketTimeoutException("response timeout"); });
    try { sent.build().newCall(login).execute(); throw new AssertionError(); }
    catch (SocketTimeoutException expected) { assert alternate.get() == 0; }

    for (String scenario : new String[]{"tls","cancel","unrelated","dns","route","connect","timeout","redirect"}) {
      AtomicInteger attempts = new AtomicInteger();
      boolean skipped = Arrays.asList("tls","cancel","unrelated").contains(scenario);
      String name = scenario.equals("unrelated") ? "test.invalid" :
          scenario.equals("redirect") ? "release-assets.githubusercontent.com" : host;
      Request request = scenario.equals("redirect") ? new Request.Builder().url("https://github.com/").build() :
          login.newBuilder().url("https://" + name + "/").build();
      alternate.set(0);
      OkHttpClient client = routes.install(new OkHttpClient.Builder()).addInterceptor(c -> {
        List<InetAddress> ips = routes.lookup(name);
        if (attempts.incrementAndGet() == 1) {
          switch(scenario) {
            case "tls": throw new SSLHandshakeException("test");
            case "cancel": c.call().cancel(); throw new ConnectException();
            case "connect": throw new ConnectException();
            case "timeout": throw new SocketTimeoutException();
            case "route": throw new NoRouteToHostException();
            default: throw new UnknownHostException();
          }
        }
        assert ips.equals(Collections.singletonList(v4));
        return reply(c,200);
      }).build();
      try (Response r = client.newCall(request).execute()) { assert !skipped && r.code() == 200; }
      catch (IOException expected) { if (!skipped) throw expected; }
      assert alternate.get() == (skipped ? 0 : 1);
      assert attempts.get() == (skipped ? 1 : 2);
      assert routes.lookup(name).get(0).equals(v6);
    }
    // Exercise OkHttp's real route selection with both DNS implementations offline.
    alternate.set(0);
    RouteFallback offline = new RouteFallback(h -> { throw new UnknownHostException(); },
      h -> { alternate.incrementAndGet(); throw new UnknownHostException(); });
    try { offline.install(new OkHttpClient.Builder().proxy(Proxy.NO_PROXY)).build().newCall(login).execute(); throw new AssertionError(); }
    catch (UnknownHostException expected) { assert alternate.get() == 1; }
    assert RouteFallback.parseAnswers(host,"{Status:0,Answer:[{type:5,data:'test.invalid'},{type:1,data:'127.0.0.1'},{type:1,data:'192.0.2.5'}]}").equals(Collections.singletonList(v4));
    System.out.println("Route fallback checks passed");
  }
  static Response reply(Interceptor.Chain c, int code) {
    return new Response.Builder().request(c.request()).protocol(Protocol.HTTP_1_1).code(code)
        .message("test").body(ResponseBody.create("",null)).build();
  }
}
