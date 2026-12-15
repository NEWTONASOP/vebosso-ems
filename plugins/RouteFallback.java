package com.vebosso.network;

import java.io.IOException;
import java.net.ConnectException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.TimeUnit;
import okhttp3.Dns;
import okhttp3.Interceptor;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Keep normal routing until OkHttp exhausts its own routes. Never change the HTTPS host. */
public final class RouteFallback implements Dns, Interceptor {
  private final Dns system;
  private final Dns alternate;
  // Synchronous interceptor, DNS and network callbacks run on the same call thread (OkHttp 4).
  private final ThreadLocal<Attempt> current = new ThreadLocal<>();

  private static final class Attempt {
    String host;
    boolean sent;
    boolean retry;
    List<InetAddress> original = Collections.emptyList();
  }

  public static OkHttpClient.Builder configure(OkHttpClient.Builder builder) {
    return new RouteFallback(Dns.SYSTEM, RouteFallback::resolveIPv4).install(builder);
  }

  RouteFallback(Dns system, Dns alternate) {
    this.system = system;
    this.alternate = alternate;
  }

  OkHttpClient.Builder install(OkHttpClient.Builder builder) {
    return builder.dns(this).addInterceptor(this).addNetworkInterceptor(chain -> {
      Attempt a = current.get();
      if (a != null) a.sent = true;
      return chain.proceed(chain.request());
    });
  }

  private static boolean supported(String host) {
    return host.endsWith(".supabase.co") || host.equals("github.com")
        || host.endsWith(".githubusercontent.com");
  }

  @Override public Response intercept(Chain chain) throws IOException {
    Request request = chain.request();
    if (!request.url().isHttps() || !supported(request.url().host())) return chain.proceed(request);
    Attempt a = new Attempt();
    current.set(a);
    try {
      return chain.proceed(request);
    } catch (UnknownHostException | NoRouteToHostException | ConnectException | SocketTimeoutException failure) {
      // A GitHub release can redirect to a different host. Only replay a read in
      // that case. A timeout during response/body transfer must never trigger a retry.
      boolean redirectedRead = (request.method().equals("GET") || request.method().equals("HEAD"))
          && !request.url().host().equals(a.host);
      if (chain.call().isCanceled() || a.host == null || !supported(a.host)
          || (a.sent && (!redirectedRead || failure instanceof SocketTimeoutException))) throw failure;
      a.retry = true;
      return chain.withConnectTimeout(6, TimeUnit.SECONDS).proceed(request);
    } finally {
      current.remove();
    }
  }

  @Override public List<InetAddress> lookup(String host) throws UnknownHostException {
    Attempt a = current.get();
    if (a == null) return system.lookup(host);
    if (!a.retry) {
      a.host = host;
      a.original = Collections.emptyList();
      a.original = system.lookup(host);
      return a.original;
    }
    if (!host.equals(a.host)) return system.lookup(host);
    try {
      return alternate.lookup(host);
    } catch (UnknownHostException unavailable) {
      List<InetAddress> v4 = new ArrayList<>();
      for (InetAddress ip : a.original) if (ip instanceof Inet4Address) v4.add(ip);
      if (v4.isEmpty()) throw unavailable;
      return v4;
    }
  }

  // Dedicated clients have no app interceptors, cookies, tokens or custom TLS settings.
  // Bootstrap resolver names locally to avoid depending on the same failing DNS server.
  private static class Resolvers {
    static final OkHttpClient client = new OkHttpClient.Builder()
        .callTimeout(3, TimeUnit.SECONDS)
        .dns(host -> {
          if (host.equals("cloudflare-dns.com")) return Collections.singletonList(InetAddress.getByName("1.1.1.1"));
          if (host.equals("dns.google")) return Collections.singletonList(InetAddress.getByName("8.8.8.8"));
          throw new UnknownHostException(host);
        })
        .followRedirects(false).build();
  }

  private static List<InetAddress> resolveIPv4(String host) throws UnknownHostException {
    for (String endpoint : Arrays.asList("https://cloudflare-dns.com/dns-query", "https://dns.google/resolve")) {
      Request query = new Request.Builder().url(endpoint + "?type=A&name=" + host)
          .header("Accept", "application/dns-json").build();
      try (Response response = Resolvers.client.newCall(query).execute()) {
        if (!response.isSuccessful() || response.body() == null) continue;
        List<InetAddress> addresses = parseAnswers(host, response.body().string());
        if (!addresses.isEmpty()) return addresses;
      } catch (IOException | JSONException ignored) {
        // A blocked resolver or non-DNS response should not prevent trying the next one.
      }
    }
    throw new UnknownHostException(host);
  }

  static List<InetAddress> parseAnswers(String host, String body) throws JSONException, UnknownHostException {
    JSONObject json = new JSONObject(body);
    JSONArray answers = json.optJSONArray("Answer");
    if (json.optInt("Status", -1) != 0 || answers == null) return Collections.emptyList();
    List<InetAddress> result = new ArrayList<>();
    for (int i = 0; i < answers.length() && result.size() < 4; i++) {
      JSONObject answer = answers.getJSONObject(i);
      if (answer.optInt("type") != 1) continue;
      String ip = answer.optString("data");
      if (!ip.matches("[0-9]{1,3}(\\.[0-9]{1,3}){3}")) continue;
      InetAddress address = InetAddress.getByName(ip);
      if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isSiteLocalAddress()
          || address.isLinkLocalAddress() || address.isMulticastAddress()) continue;
      result.add(InetAddress.getByAddress(host, address.getAddress()));
    }
    return result;
  }
}
