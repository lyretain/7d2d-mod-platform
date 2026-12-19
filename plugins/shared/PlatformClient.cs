using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;

namespace ModPlatform.Shared
{
    public sealed class PlatformClient : IDisposable
    {
        private readonly HttpClient http;
        private readonly string baseUrl;

        public PlatformClient(string baseUrl)
        {
            this.baseUrl = baseUrl.TrimEnd('/');
            http = new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
        }

        public async Task<ServerAssignment> GetAssignmentAsync(string serverId, string token, CancellationToken cancellationToken)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Get, baseUrl + "/api/v1/servers/" + Uri.EscapeDataString(serverId) + "/assignment"))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                using (var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false))
                {
                    response.EnsureSuccessStatusCode();
                    var json = await response.Content.ReadAsStringAsync().ConfigureAwait(false);
                    var assignment = VerifiedManifest.Decode<ServerAssignment>(json);
                    if (assignment == null || assignment.ServerId != serverId)
                        throw new InvalidDataException("Assignment server ID mismatch.");
                    if (assignment.Manifest != null)
                    {
                        var document = VerifiedManifest.Parse(json)["manifest"] as JObject;
                        assignment.Manifest = await VerifyAsync(document, assignment.PackId, cancellationToken).ConfigureAwait(false);
                    }
                    return assignment;
                }
            }
        }

        public async Task<ServerResolve> ResolveServerAsync(string address, CancellationToken cancellationToken)
        {
            return await ResolveServerAsync(address, null, cancellationToken).ConfigureAwait(false);
        }

        public async Task<ServerResolve> ResolveServerAsync(string address, string serverId, CancellationToken cancellationToken)
        {
            var query = !string.IsNullOrEmpty(serverId)
                ? "serverId=" + Uri.EscapeDataString(serverId)
                : "address=" + Uri.EscapeDataString(address ?? "");
            using (var response = await http.GetAsync(baseUrl + "/api/v1/public/servers/resolve?" + query, cancellationToken).ConfigureAwait(false))
            {
                if (response.StatusCode == System.Net.HttpStatusCode.NotFound)
                    throw new InvalidOperationException("No registered server matches " + (string.IsNullOrEmpty(serverId) ? address : serverId));
                await EnsureOk(response).ConfigureAwait(false);
                using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                    return Deserialize<ServerResolve>(stream);
            }
        }

        public async Task<PackManifest> GetLatestPackAsync(string packId, CancellationToken cancellationToken)
        {
            using (var response = await http.GetAsync(baseUrl + "/api/v1/public/packs/" + Uri.EscapeDataString(packId) + "/latest", cancellationToken).ConfigureAwait(false))
            {
                await EnsureOk(response).ConfigureAwait(false);
                var document = VerifiedManifest.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                return await VerifyAsync(document, packId, cancellationToken).ConfigureAwait(false);
            }
        }

        async Task<PackManifest> VerifyAsync(JObject document, string packId, CancellationToken cancellationToken)
        {
            using (var response = await http.GetAsync(baseUrl + "/api/v1/public-key", cancellationToken).ConfigureAwait(false))
            {
                await EnsureOk(response).ConfigureAwait(false);
                var keys = VerifiedManifest.Parse(await response.Content.ReadAsStringAsync().ConfigureAwait(false));
                var origin = new Uri(baseUrl);
                var endpoint = response.RequestMessage.RequestUri;
                var secureFirstUse = (origin.Scheme == Uri.UriSchemeHttps && endpoint.Scheme == Uri.UriSchemeHttps)
                    || (origin.IsLoopback && endpoint.IsLoopback);
                return VerifiedManifest.Verify(document, packId, keys, secureFirstUse);
            }
        }

        public async Task SubmitHandshakeAsync(string address, IList<string> playerIds, HandshakeHello hello, CancellationToken cancellationToken)
        {
            await SubmitHandshakeAsync(null, address, playerIds, hello, cancellationToken).ConfigureAwait(false);
        }

        public async Task SubmitHandshakeAsync(string serverId, string address, IList<string> playerIds, HandshakeHello hello, CancellationToken cancellationToken)
        {
            var body = new HandshakeSubmit
            {
                ServerId = serverId,
                Address = address,
                PlayerIds = playerIds == null ? new List<string>() : new List<string>(playerIds),
                Hello = hello
            };
            using (var content = new StringContent(Serialize(body), Encoding.UTF8, "application/json"))
            using (var response = await http.PostAsync(baseUrl + "/api/v1/public/handshakes", content, cancellationToken).ConfigureAwait(false))
                response.EnsureSuccessStatusCode();
        }

        public async Task<HandshakeHello> ClaimHandshakeAsync(string serverId, string token, IList<string> playerIds, CancellationToken cancellationToken)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/api/v1/servers/" + Uri.EscapeDataString(serverId) + "/pending-handshake/claim"))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                request.Content = new StringContent(Serialize(new HandshakeClaimRequest
                {
                    PlayerIds = playerIds == null ? new List<string>() : new List<string>(playerIds)
                }), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false))
                {
                    if (response.StatusCode == System.Net.HttpStatusCode.NotFound) return null;
                    response.EnsureSuccessStatusCode();
                    using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                    {
                        var result = Deserialize<HandshakeClaimResult>(stream);
                        return result == null ? null : result.Hello;
                    }
                }
            }
        }

        public async Task SendDiagnosticAsync(DiagnosticEvent value, CancellationToken cancellationToken)
        {
            var json = Serialize(value);
            using (var content = new StringContent(json, Encoding.UTF8, "application/json"))
            using (var response = await http.PostAsync(baseUrl + "/api/v1/diagnostics", content, cancellationToken).ConfigureAwait(false))
                response.EnsureSuccessStatusCode();
        }

        public async Task ReportAddressesAsync(string serverId, string token, IList<string> addresses, CancellationToken cancellationToken)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Put, baseUrl + "/api/v1/servers/" + Uri.EscapeDataString(serverId) + "/addresses"))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                request.Content = new StringContent(Serialize(new AddressReport { PublicAddresses = addresses == null ? new List<string>() : new List<string>(addresses) }), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false))
                    response.EnsureSuccessStatusCode();
            }
        }

        public async Task SendSyncStatusAsync(string serverId, string token, ServerSyncStatus status, CancellationToken cancellationToken)
        {
            using (var request = new HttpRequestMessage(HttpMethod.Post, baseUrl + "/api/v1/servers/" + Uri.EscapeDataString(serverId) + "/sync-status"))
            {
                request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                request.Content = new StringContent(Serialize(status), Encoding.UTF8, "application/json");
                using (var response = await http.SendAsync(request, cancellationToken).ConfigureAwait(false))
                    response.EnsureSuccessStatusCode();
            }
        }

        static async Task EnsureOk(HttpResponseMessage response)
        {
            if (response.IsSuccessStatusCode) return;
            var body = "";
            try { body = await response.Content.ReadAsStringAsync().ConfigureAwait(false); } catch { }
            var detail = body;
            var codeAt = body.IndexOf("\"code\":\"", StringComparison.Ordinal);
            if (codeAt >= 0)
            {
                var start = codeAt + 8;
                var end = body.IndexOf('"', start);
                var messageAt = body.IndexOf("\"message\":\"", StringComparison.Ordinal);
                var code = end > start ? body.Substring(start, end - start) : "";
                var message = "";
                if (messageAt >= 0)
                {
                    var mStart = messageAt + 11;
                    var mEnd = body.IndexOf('"', mStart);
                    if (mEnd > mStart) message = body.Substring(mStart, mEnd - mStart);
                }
                detail = string.IsNullOrEmpty(message) ? code : code + ": " + message;
            }
            throw new InvalidOperationException(((int)response.StatusCode) + " " + detail);
        }

        public static string Serialize<T>(T value)
        {
            var serializer = new DataContractJsonSerializer(typeof(T));
            using (var stream = new MemoryStream())
            {
                serializer.WriteObject(stream, value);
                var json = Encoding.UTF8.GetString(stream.ToArray());
                // Cached assignments must retain signed extension fields not
                // represented in the game DTO (e.g. required and overlay name).
                if (value is ServerAssignment assignment && assignment.Manifest?.Proof != null)
                {
                    var document = VerifiedManifest.Parse(json);
                    document["manifest"] = VerifiedManifest.Parse(assignment.Manifest.Proof.Json);
                    return document.ToString(Newtonsoft.Json.Formatting.None);
                }
                return json;
            }
        }

        public static T Deserialize<T>(Stream stream)
        {
            return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(stream);
        }

        public void Dispose() { http.Dispose(); }
    }
}
