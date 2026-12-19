using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using Org.BouncyCastle.Crypto.Parameters;
using Org.BouncyCastle.Crypto.Signers;
using Org.BouncyCastle.Security;

namespace ModPlatform.Shared
{
    // Immutable input for installation. A caller cannot change a verified DTO's
    // roots, URLs or hashes between the network request and the filesystem swap.
    internal sealed class VerifiedManifest
    {
        internal readonly string Json;
        readonly string keyId;
        readonly string publicKey;
        readonly bool allowFirstUse;

        VerifiedManifest(JObject document, string keyId, string publicKey, bool allowFirstUse)
        {
            Json = document.ToString(Formatting.None);
            this.keyId = keyId;
            this.publicKey = publicKey;
            this.allowFirstUse = allowFirstUse;
        }

        internal static JObject Parse(string text)
        {
            using (var reader = new JsonTextReader(new StringReader(text)) { DateParseHandling = DateParseHandling.None, MaxDepth = 64 })
            {
                var value = JObject.Load(reader, new JsonLoadSettings { DuplicatePropertyNameHandling = DuplicatePropertyNameHandling.Error });
                if (reader.Read()) throw new InvalidDataException("Unexpected trailing JSON.");
                return value;
            }
        }

        internal static T Decode<T>(string json)
        {
            using (var stream = new MemoryStream(Encoding.UTF8.GetBytes(json)))
                return PlatformClient.Deserialize<T>(stream);
        }

        internal PackManifest Snapshot()
        {
            var manifest = Decode<PackManifest>(Json);
            if (manifest.SchemaVersion != 1 || manifest.PackVersion <= 0 || manifest.Mods == null)
                throw new InvalidDataException("Unsupported or incomplete pack manifest.");
            CheckLifetime(manifest);
            manifest.Proof = this;
            return manifest;
        }

        internal static void CheckLifetime(PackManifest manifest)
        {
            var now = DateTimeOffset.UtcNow;
            var issued = Timestamp(manifest.IssuedAt);
            var expires = Timestamp(manifest.ExpiresAt);
            if (issued > now.AddMinutes(5) || expires <= now || expires <= issued)
                throw new InvalidDataException("Pack manifest expired or not yet valid.");
        }

        static DateTimeOffset Timestamp(string value)
        {
            if (!DateTimeOffset.TryParseExact(value, "yyyy-MM-dd'T'HH:mm:ss.FFFFFFF'Z'", CultureInfo.InvariantCulture,
                DateTimeStyles.AssumeUniversal | DateTimeStyles.AdjustToUniversal, out var timestamp))
                throw new InvalidDataException("Missing or invalid UTC manifest timestamp.");
            return timestamp;
        }

        internal static PackManifest Verify(JObject document, string expectedPackId, JObject keyring, bool allowFirstUse = false)
        {
            if (document == null || string.IsNullOrWhiteSpace(expectedPackId) || (string)document["packId"] != expectedPackId)
                throw new InvalidDataException("Manifest pack ID differs from the assignment.");
            var signing = document["signing"] as JObject;
            var id = (string)signing?["keyId"];
            if (string.IsNullOrWhiteSpace(id) || (string)signing["algorithm"] != "Ed25519")
                throw new InvalidDataException("Missing Ed25519 manifest signature.");
            var signature = Convert.FromBase64String((string)signing["signature"] ?? "");
            var encodedKey = Lookup(keyring, id);
            var key = PublicKeyFactory.CreateKey(Convert.FromBase64String(encodedKey)) as Ed25519PublicKeyParameters;
            if (key == null || signature.Length != 64) throw new InvalidDataException("Invalid Ed25519 key or signature.");

            var unsigned = (JObject)document.DeepClone();
            unsigned.Remove("signing");
            var bytes = Encoding.UTF8.GetBytes(CanonicalJson(unsigned));
            var verifier = new Ed25519Signer();
            verifier.Init(false, key);
            verifier.BlockUpdate(bytes, 0, bytes.Length);
            if (!verifier.VerifySignature(signature)) throw new InvalidDataException("Manifest signature verification failed.");
            return new VerifiedManifest(document, id, encodedKey, allowFirstUse).Snapshot();
        }

        static string Lookup(JObject keyring, string id)
        {
            var keys = keyring["keys"] as JArray;
            var match = keys == null ? keyring : keys.OfType<JObject>().SingleOrDefault(k => (string)k["keyId"] == id);
            if (match == null || (string)match["keyId"] != id || (string)match["algorithm"] != "Ed25519"
                || !string.IsNullOrEmpty((string)match["revokedAt"]) || string.IsNullOrEmpty((string)match["publicKey"]))
                throw new InvalidDataException("Unknown or revoked manifest signing key: " + id);
            return (string)match["publicKey"];
        }

        internal const string PinFile = "plugin-trusted-key.json";

        internal void CheckPin(string control)
        {
            // Respect the external updater's existing trust decision without
            // replacing its keyring. Pin actual SPKI bytes, not only a key ID.
            var pin = Path.Combine(control, PinFile);
            var external = Path.Combine(control, "trusted-key.json");
            foreach (var file in new[] { pin, external })
            {
                if (File.Exists(file) && Lookup(Parse(File.ReadAllText(file)), keyId) != publicKey)
                    throw new InvalidDataException("Signing key changed; administrator approval is required.");
            }
            if (!File.Exists(pin))
            {
                if (!allowFirstUse && !File.Exists(external))
                    throw new InvalidDataException("First use requires HTTPS, loopback, or a preinstalled trusted key.");
                var key = new JObject { ["algorithm"] = "Ed25519", ["keyId"] = keyId, ["publicKey"] = publicKey };
                PackSync.WriteAtomic(pin, key.ToString(Formatting.None));
            }
        }

        // apps/api/src/util.js canonicalJson: UTF-16 ordinal keys, array order
        // preserved. The pack schema uses only safe integer numbers.
        static string CanonicalJson(JToken value)
        {
            switch (value.Type)
            {
                case JTokenType.Object:
                    return "{" + string.Join(",", ((JObject)value).Properties().OrderBy(p => p.Name, StringComparer.Ordinal)
                        .Select(p => Quote(p.Name) + ":" + CanonicalJson(p.Value))) + "}";
                case JTokenType.Array:
                    return "[" + string.Join(",", value.Children().Select(CanonicalJson)) + "]";
                case JTokenType.String: return Quote((string)value);
                case JTokenType.Boolean: return (bool)value ? "true" : "false";
                case JTokenType.Null: return "null";
                case JTokenType.Integer:
                    var number = (long)value;
                    if (number >= -9007199254740991L && number <= 9007199254740991L)
                        return number.ToString(CultureInfo.InvariantCulture);
                    break;
            }
            throw new InvalidDataException("Unsupported JSON value in signed manifest.");
        }

        static string Quote(string value)
        {
            // JSON.stringify leaves these three characters literal. Split before
            // escaping so an actual backslash-u sequence cannot be confused with one.
            var result = new StringBuilder("\"");
            int start = 0;
            for (int i = 0; i <= value.Length; i++)
            {
                if (i < value.Length && value[i] != '\u0085' && value[i] != '\u2028' && value[i] != '\u2029') continue;
                var part = JsonConvert.ToString(value.Substring(start, i - start));
                result.Append(part, 1, part.Length - 2);
                if (i < value.Length) result.Append(value[i]);
                start = i + 1;
            }
            return result.Append('"').ToString();
        }
    }
}
