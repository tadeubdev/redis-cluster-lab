# README.md (simples)

## Subir os nós
docker compose up -d
docker ps

## Criar o cluster (rede interna do compose)
docker exec -it redis-node-1 redis-cli --cluster create \
  redis-node-1:7001 \
  redis-node-2:7002 \
  redis-node-3:7003 \
  redis-node-4:7004 \
  redis-node-5:7005 \
  redis-node-6:7006 \
  --cluster-replicas 1

## Verificar
docker exec -it redis-node-1 redis-cli -p 7001 cluster info
docker exec -it redis-node-1 redis-cli -p 7001 cluster nodes

## Rodar o cliente Node
npm init -y
npm i ioredis
node app.js

## Teste de failover (derrubar 1 master)
docker stop redis-node-1
# observe no terminal: [err]... e depois [failover] ... RECOVERED ... ms

## Subir de volta
docker start redis-node-1

## Ver a distribuição de slots
docker exec -it redis-node-1 redis-cli -c -p 7001 cluster slots