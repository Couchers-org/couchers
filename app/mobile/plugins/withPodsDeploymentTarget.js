// Xcode 27 errors on pod targets below iOS 15. React Native bumps each pod's
// main target but not its resource bundles (e.g. Sentry-Sentry), so bump all.
const { withPodfile } = require("expo/config-plugins");

const MARKER = "# withPodsDeploymentTarget";

const SNIPPET = `
    ${MARKER}
    installer.pods_project.targets.each do |target|
      target.build_configurations.each do |config|
        current = config.build_settings["IPHONEOS_DEPLOYMENT_TARGET"].to_f
        if current < min_ios_version_supported.to_f
          config.build_settings["IPHONEOS_DEPLOYMENT_TARGET"] = min_ios_version_supported
        end
      end
    end`;

module.exports = function withPodsDeploymentTarget(config) {
  return withPodfile(config, (cfg) => {
    const podfile = cfg.modResults.contents;
    if (podfile.includes(MARKER)) return cfg;
    const anchor =
      /(post_install do \|installer\|[\s\S]*?react_native_post_install\([\s\S]*?\n\s*\))/;
    if (!anchor.test(podfile)) {
      throw new Error(
        "withPodsDeploymentTarget: post_install anchor not found",
      );
    }
    cfg.modResults.contents = podfile.replace(anchor, `$1\n${SNIPPET}`);
    return cfg;
  });
};
