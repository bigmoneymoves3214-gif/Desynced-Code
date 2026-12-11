// Packaging may run on an Intel Mac while targeting Apple Silicon.
export function runtimeArchitecture(host, requested) {
  const arch = requested || host.arch;
  if (!['x64', 'arm64'].includes(arch)) {
    throw new Error(`Unsupported bundled Node architecture: ${arch}`);
  }
  if (requested && host.platform !== 'darwin' && arch !== host.arch) {
    throw new Error('Cross-architecture runtime packaging is only configured for macOS');
  }
  return arch;
}
