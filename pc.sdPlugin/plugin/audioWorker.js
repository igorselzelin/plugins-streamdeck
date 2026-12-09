// Listens to what the PC is playing (WASAPI loopback of the default output — not the
// microphone) and reports the level of a few frequency bands ~20 times a second. Nothing is
// recorded. It runs in a PowerShell helper that compiles the C# below, so there is nothing
// to install. Lines on stdout: "ready" once, then one "v v v …" (0–100) per update.
const { spawn } = require('child_process');

const CSHARP = String.raw`
using System;
using System.Runtime.InteropServices;
using System.Threading;

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator { }

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int EnumAudioEndpoints(int flow, int mask, out IntPtr devices);
    int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object result);
    int OpenPropertyStore(int access, out IntPtr store);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
    int Initialize(int shareMode, int flags, long duration, long periodicity, IntPtr format, IntPtr session);
    int GetBufferSize(out uint frames);
    int GetStreamLatency(out long latency);
    int GetCurrentPadding(out uint frames);
    int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    int GetMixFormat(out IntPtr format);
    int GetDevicePeriod(out long normal, out long minimum);
    int Start();
    int Stop();
    int Reset();
    int SetEventHandle(IntPtr handle);
    int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
    int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong position, out ulong time);
    int ReleaseBuffer(uint frames);
    int GetNextPacketSize(out uint frames);
}

public static class Levels {
    const int N = 2048;
    const int LOOPBACK = 0x00020000;
    const int SILENT = 2;

    static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }

    static void Fft(double[] re, double[] im) {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { double t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double angle = -2 * Math.PI / len;
            double wr = Math.Cos(angle), wi = Math.Sin(angle);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    double vr = re[b] * cr - im[b] * ci, vi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - vr; im[b] = im[a] - vi;
                    re[a] += vr; im[a] += vi;
                    double next = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr; cr = next;
                }
            }
        }
    }

    // Loudness of each band (log spaced, 50 Hz – 14 kHz) in dB, from the last N samples
    public static double[] Bands(float[] ring, int head, int rate, int count) {
        double[] re = new double[N], im = new double[N];
        for (int i = 0; i < N; i++) re[i] = ring[(head + i) % N] * (0.5 - 0.5 * Math.Cos(2 * Math.PI * i / (N - 1)));
        Fft(re, im);
        double[] db = new double[count];
        double low = 50, high = 14000;
        for (int band = 0; band < count; band++) {
            int from = (int)(low * Math.Pow(high / low, (double)band / count) * N / rate);
            int to = (int)(low * Math.Pow(high / low, (double)(band + 1) / count) * N / rate);
            from = Math.Max(1, from);
            to = Math.Min(N / 2, Math.Max(from + 1, to));
            double peak = 0;
            for (int i = from; i < to; i++) peak = Math.Max(peak, Math.Sqrt(re[i] * re[i] + im[i] * im[i]));
            // music loses energy towards the treble: lift it ~3 dB per octave
            double center = (from + to) * 0.5 * rate / N;
            db[band] = 20 * Math.Log10(peak / (N / 4) + 1e-9) + 3 * Math.Log(center / 500, 2);
        }
        return db;
    }

    static string DefaultId(IMMDeviceEnumerator enumerator, out IMMDevice device) {
        Check(enumerator.GetDefaultAudioEndpoint(0, 0, out device));
        string id;
        Check(device.GetId(out id));
        return id;
    }

    public static void Run(int count) {
        // The plugin closing our stdin (or dying) ends this process
        Thread watch = new Thread(delegate() { while (Console.In.ReadLine() != null) { } Environment.Exit(0); });
        watch.IsBackground = true;
        watch.Start();

        IMMDeviceEnumerator enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
        IMMDevice device;
        string deviceId = DefaultId(enumerator, out device);

        Guid clientId = typeof(IAudioClient).GUID;
        object o;
        Check(device.Activate(ref clientId, 23, IntPtr.Zero, out o));
        IAudioClient client = (IAudioClient)o;
        IntPtr format;
        Check(client.GetMixFormat(out format));
        int channels = Marshal.ReadInt16(format, 2);
        int rate = Marshal.ReadInt32(format, 4);
        int bits = Marshal.ReadInt16(format, 14);
        Check(client.Initialize(0, LOOPBACK, 2000000, 0, format, IntPtr.Zero));
        Guid captureId = typeof(IAudioCaptureClient).GUID;
        Check(client.GetService(ref captureId, out o));
        IAudioCaptureClient capture = (IAudioCaptureClient)o;
        Check(client.Start());
        Console.WriteLine("ready");

        float[] ring = new float[N];
        float[] samples = new float[0];
        short[] shorts = new short[0];
        int head = 0;
        double reference = -30;   // loudest recent band: bars are drawn relative to it
        var clock = System.Diagnostics.Stopwatch.StartNew();
        long lastData = 0, lastSend = 0, lastDeviceCheck = 0;

        while (true) {
            Thread.Sleep(10);
            uint frames;
            Check(capture.GetNextPacketSize(out frames));
            while (frames > 0) {
                IntPtr data; uint flags; ulong position, time;
                Check(capture.GetBuffer(out data, out frames, out flags, out position, out time));
                int total = (int)frames * channels;
                if (samples.Length < total) { samples = new float[total]; shorts = new short[total]; }
                if ((flags & SILENT) != 0) Array.Clear(samples, 0, total);
                else if (bits == 32) Marshal.Copy(data, samples, 0, total);
                else if (bits == 16) {
                    Marshal.Copy(data, shorts, 0, total);
                    for (int i = 0; i < total; i++) samples[i] = shorts[i] / 32768f;
                }
                for (int f = 0; f < frames; f++) {
                    float mono = 0;
                    for (int c = 0; c < channels; c++) mono += samples[f * channels + c];
                    ring[head] = mono / channels;
                    head = (head + 1) % N;
                }
                Check(capture.ReleaseBuffer(frames));
                lastData = clock.ElapsedMilliseconds;
                Check(capture.GetNextPacketSize(out frames));
            }

            long now = clock.ElapsedMilliseconds;
            if (now - lastData > 150) Array.Clear(ring, 0, N);   // nothing playing: no packets arrive
            if (now - lastSend >= 50) {
                lastSend = now;
                double[] db = Bands(ring, head, rate, count);
                double loudest = -200;
                foreach (double v in db) loudest = Math.Max(loudest, v);
                // follow the volume: rise quickly but not at once (so beats stick out), drift
                // down slowly, never amplify near-silence
                reference = loudest > reference ? reference + (loudest - reference) * 0.2 : Math.Max(-55, reference - 0.15);
                string line = "";
                for (int b = 0; b < count; b++) {
                    // a band at the reference level fills ~80%, leaving headroom for peaks
                    double level = Math.Max(0, Math.Min(1, (db[b] - (reference - 28)) / 35));
                    line += (b > 0 ? " " : "") + (int)Math.Round(level * 100);
                }
                Console.WriteLine(line);
            }
            if (now - lastDeviceCheck > 2000) {
                lastDeviceCheck = now;
                IMMDevice current;
                // e.g. headphones plugged in: exit, the plugin starts us again on the new one
                if (DefaultId(enumerator, out current) != deviceId) return;
            }
        }
    }
}
`;

const script = bands => `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -TypeDefinition @'
${CSHARP}
'@
[Levels]::Run(${bands})
`;

const RESTART_MS = 2000;

class AudioWorker {
    constructor(bands, onLevels, log) {
        this.bands = bands;
        this.onLevels = onLevels;
        this.log = log;
        this.child = null;
        this.retry = null;
        this.wanted = false;
    }

    start() {
        this.wanted = true;
        if (this.child) return;
        const encoded = Buffer.from(script(this.bands), 'utf16le').toString('base64');
        const child = spawn('powershell.exe', [
            '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded
        ], { windowsHide: true });
        this.child = child;

        let buffer = '';
        child.stdout.on('data', d => {
            buffer += d;
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop();
            const last = lines.filter(l => /^\d/.test(l)).pop(); // only the newest matters
            if (last) this.onLevels(last.split(' ').map(n => Number(n) / 100));
        });
        child.stderr.on('data', d => this.log.error('audio worker:', d.toString().trim().slice(0, 500)));
        child.on('error', err => this.log.error('audio worker:', err.message));
        child.on('close', () => {
            if (this.child !== child) return;
            this.child = null;
            if (this.wanted) this.retry = setTimeout(() => this.start(), RESTART_MS);
        });
    }

    stop() {
        this.wanted = false;
        clearTimeout(this.retry);
        this.child?.kill();
        this.child = null;
    }
}

module.exports = { AudioWorker, script };
