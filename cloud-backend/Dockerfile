FROM eclipse-temurin:21-jre
WORKDIR /app
COPY target/deletelens-cloud.jar /app/service.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=65", "-Djava.io.tmpdir=/tmp", "-jar", "/app/service.jar"]
