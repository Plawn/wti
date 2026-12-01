package io.wti.quarkus.deployment;

import io.quarkus.deployment.annotations.BuildProducer;
import io.quarkus.deployment.annotations.BuildStep;
import io.quarkus.deployment.annotations.ExecutionTime;
import io.quarkus.deployment.annotations.Record;
import io.quarkus.deployment.builditem.FeatureBuildItem;
import io.quarkus.deployment.builditem.LaunchModeBuildItem;
import io.quarkus.deployment.builditem.nativeimage.NativeImageResourceBuildItem;
import io.quarkus.smallrye.openapi.deployment.spi.OpenApiDocumentBuildItem;
import io.quarkus.vertx.http.deployment.NonApplicationRootPathBuildItem;
import io.quarkus.vertx.http.deployment.RouteBuildItem;
import io.quarkus.vertx.http.runtime.HandlerType;
import io.quarkus.vertx.http.runtime.management.ManagementInterfaceBuildTimeConfig;
import io.wti.quarkus.runtime.WtiConfig;
import io.wti.quarkus.runtime.WtiRecorder;
import org.eclipse.microprofile.config.ConfigProvider;

import java.util.List;

/**
 * Build steps for WTI Quarkus extension.
 */
public class WtiProcessor {

    private static final String FEATURE = "wti";
    private static final String WTI_WEBJAR_PREFIX = "META-INF/resources/wti/";
    private static final List<String> WTI_RESOURCES = List.of(
            "wti-element.iife.js",
            "wti-element.es.js",
            "wti-element.css"
    );

    /** Config key holding the path of the default OpenAPI document, relative to the non-application root. */
    private static final String OPENAPI_PATH_KEY = "quarkus.smallrye-openapi.path";
    /** Default value of {@link #OPENAPI_PATH_KEY}, used when quarkus-smallrye-openapi is not on the classpath. */
    private static final String OPENAPI_PATH_DEFAULT = "openapi";
    /** Config key deciding whether the OpenAPI document is published on the management interface. */
    private static final String OPENAPI_MANAGEMENT_KEY = "quarkus.smallrye-openapi.management.enabled";

    @BuildStep
    FeatureBuildItem feature() {
        return new FeatureBuildItem(FEATURE);
    }

    @BuildStep
    void registerResources(BuildProducer<NativeImageResourceBuildItem> resources) {
        // Register WTI static resources for native image
        for (String resource : WTI_RESOURCES) {
            resources.produce(new NativeImageResourceBuildItem(WTI_WEBJAR_PREFIX + resource));
        }
    }

    @BuildStep
    @Record(ExecutionTime.RUNTIME_INIT)
    void registerRoutes(
            WtiConfig config,
            WtiRecorder recorder,
            LaunchModeBuildItem launchMode,
            NonApplicationRootPathBuildItem nonApplicationRootPath,
            ManagementInterfaceBuildTimeConfig managementConfig,
            List<OpenApiDocumentBuildItem> openApiDocuments,
            BuildProducer<RouteBuildItem> routes) {

        // Skip if disabled
        if (!config.enable()) {
            return;
        }

        // Only include in dev/test mode unless alwaysInclude is set
        if (!config.alwaysInclude() && launchMode.getLaunchMode().isDevOrTest() == false) {
            return;
        }

        String path = config.path();
        String theme = config.theme();
        String locale = config.locale();

        // When quarkus.management.enabled is on, smallrye-openapi publishes /q/openapi on the
        // management interface (quarkus.smallrye-openapi.management.enabled defaults to true), so
        // the UI has to follow it there - exactly what quarkus-swagger-ui does. Otherwise the page
        // would be served on the main port while the spec it fetches only answers on the
        // management port.
        boolean onManagement = managementConfig.enabled()
                && ConfigProvider.getConfig().getOptionalValue(OPENAPI_MANAGEMENT_KEY, Boolean.class).orElse(false);

        String openApiPath = ConfigProvider.getConfig()
                .getOptionalValue(OPENAPI_PATH_KEY, String.class)
                .orElse(OPENAPI_PATH_DEFAULT);

        // Absolute paths as actually served, honouring quarkus.http.root-path,
        // quarkus.http.non-application-root-path and quarkus.management.root-path.
        String resolvedPath = resolve(nonApplicationRootPath, managementConfig, launchMode, onManagement, path);
        String specUrl = config.specUrl()
                .orElseGet(() -> resolve(nonApplicationRootPath, managementConfig, launchMode, onManagement,
                        openApiPath));

        // Extract title and description from OpenAPI spec, config values override
        String title = config.title().orElse(null);
        String description = config.description().orElse(null);

        for (OpenApiDocumentBuildItem openApiDocument : openApiDocuments) {
            if (!openApiDocument.isDefaultDocument()) {
                continue;
            }
            // getSmallRyeOpenAPI().model() is available on Quarkus 3.31+ and 4.x;
            // getOpenApiDocument() was removed in Quarkus 4.
            var openApi = openApiDocument.getSmallRyeOpenAPI().model();
            if (openApi.getInfo() != null) {
                if (title == null && openApi.getInfo().getTitle() != null) {
                    title = openApi.getInfo().getTitle();
                }
                if (description == null && openApi.getInfo().getDescription() != null) {
                    description = openApi.getInfo().getDescription();
                }
            }
            break;
        }

        // Redirect from base path to index.html
        routes.produce(management(nonApplicationRootPath.routeBuilder(), onManagement)
                .route(path)
                .handler(recorder.createRedirectHandler(resolvedPath))
                .routeConfigKey("quarkus.wti.path")
                .displayOnNotFoundPage("WTI API Documentation")
                .build());

        // Serve index.html with injected configuration
        routes.produce(management(nonApplicationRootPath.routeBuilder(), onManagement)
                .route(path + "/index.html")
                .handler(recorder.createIndexHandler(specUrl, title, description, theme, locale))
                .build());

        // Serve static resources from classpath
        routes.produce(management(nonApplicationRootPath.routeBuilder(), onManagement)
                .route(path + "/*")
                .handlerType(HandlerType.BLOCKING)
                .handler(recorder.createStaticHandler(resolvedPath))
                .build());
    }

    private static RouteBuildItem.Builder management(RouteBuildItem.Builder builder, boolean onManagement) {
        return onManagement ? builder.management() : builder;
    }

    /**
     * Resolve a configured path to the absolute path it is actually served on. Paths on the
     * management interface are resolved against {@code quarkus.management.root-path}; the
     * {@code extensionOverride} flag is false on purpose so we get a path and not a
     * {@code http://host:port/...} URL: the UI and the spec sit on the same interface, so a plain
     * path keeps the fetch same-origin.
     */
    private static String resolve(NonApplicationRootPathBuildItem nonApplicationRootPath,
            ManagementInterfaceBuildTimeConfig managementConfig,
            LaunchModeBuildItem launchMode,
            boolean onManagement,
            String path) {
        if (onManagement) {
            return nonApplicationRootPath.resolveManagementPath(path, managementConfig, launchMode, false);
        }
        return nonApplicationRootPath.resolvePath(path);
    }
}
