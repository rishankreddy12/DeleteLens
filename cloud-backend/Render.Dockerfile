FROM node:24-bookworm-slim AS rules
WORKDIR /src
COPY frontend/package*.json ./frontend/
RUN npm --prefix frontend ci --ignore-scripts --no-fund --no-audit
COPY frontend/cloud ./frontend/cloud
COPY cloud-backend/engine ./cloud-backend/engine
COPY cloud-backend/build-engine.mjs ./cloud-backend/
RUN node cloud-backend/build-engine.mjs

FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /service
COPY cloud-backend/pom.xml ./
COPY cloud-backend/src ./src
COPY --from=rules /src/cloud-backend/target/classes/engine.js ./src/main/resources/engine.js
RUN mvn -B -ntp -Dexec.skip=true package && \
    java -Djarmode=tools -jar target/deletelens-cloud.jar extract --destination /runtime --application-filename service.jar

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /runtime/ ./
# Train the JVM class archive on the same JRE as production. No production
# credentials or database connections are used during this build-only run.
RUN RENDER=true DL_GATEWAY_KEY=build-only-placeholder-never-used-at-runtime \
    java -XX:+UseSerialGC -XX:ActiveProcessorCount=1 -XX:TieredStopAtLevel=1 \
    -Xms64m -Xmx270m -XX:ArchiveClassesAtExit=/app/service.jsa \
    -Dspring.context.exit=onRefresh -jar service.jar && test -s service.jsa
USER 10001:10001
EXPOSE 10000
ENV DL_OTP_DELIVERY=vercel
ENTRYPOINT ["java","-XX:SharedArchiveFile=/app/service.jsa","-XX:+UseSerialGC","-XX:ActiveProcessorCount=1","-XX:TieredStopAtLevel=1","-Xms64m","-Xmx270m","-XX:NewRatio=5","-XX:MaxDirectMemorySize=20m","-XX:ReservedCodeCacheSize=32m","-XX:+ExitOnOutOfMemoryError","-jar","service.jar"]
