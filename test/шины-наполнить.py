# Наполняет свои тестовые Kafka (127.0.0.1:9092) и RabbitMQ (127.0.0.1:5672). Нужны confluent-kafka и pika. Настоящие серверы не трогать.
import json, time, uuid
import pika
from confluent_kafka import Producer
from confluent_kafka.admin import AdminClient, NewTopic

B = {"bootstrap.servers": "127.0.0.1:9092"}
Z = ("none", "gzip", "snappy", "lz4", "zstd")
admin = AdminClient(B)
names = ["tx", "orders", "out", *[f"z-{z}" for z in Z]]
have = admin.list_topics(timeout=10).topics
for f in admin.delete_topics([n for n in names if n in have]).values() if any(n in have for n in names) else []: f.result()
time.sleep(1)
for f in admin.create_topics([NewTopic(n, 1, 1) for n in names]).values(): f.result()

def ev(n, **k):
    return json.dumps({"type": "order", "id": n, "total": n + .5, "at": "2026-12-23T17:00:00Z", **k}, ensure_ascii=False).encode()

p = Producer({**B, "transactional.id": str(uuid.uuid4()), "linger.ms": 0}); p.init_transactions()
for n, ok in ((1, 1), (2, 0), (3, 1), (4, 0), (5, 1)):
    p.begin_transaction()
    for i in range(3): p.produce("tx", ev(n * 10 + i)); p.flush()
    p.commit_transaction() if ok else p.abort_transaction()
o = Producer(B)
for body in (ev(1), ev(2, total="много"), b"not json", json.dumps({"type": "refund", "id": 3}).encode(), b"\0\0\0\0\1\4abc", None, ev(1), ev(1, total=7)): o.produce("orders", body, key="k")
o.flush()
for z in Z:
    q = Producer({**B, "compression.type": z, "linger.ms": 200})
    for i in range(8): q.produce(f"z-{z}", ev(i, note="повтор повтор повтор " * 9))
    q.flush()
c = pika.BlockingConnection(pika.ConnectionParameters("127.0.0.1", credentials=pika.PlainCredentials("ivan", "secret-1")))
h = c.channel()
for n in ("mine", "busy"): h.queue_declare(n, durable=True); h.queue_purge(n)
h.basic_consume("busy", lambda *a: None)
print("готово", flush=True)
c.process_data_events(25)
