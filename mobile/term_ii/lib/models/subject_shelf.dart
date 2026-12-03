import '../config/vault_config.dart';

class SubjectShelf {
  const SubjectShelf({
    required this.id,
    required this.slot,
    required this.title,
    required this.category,
    required this.description,
    required this.path,
    required this.entry,
    required this.status,
    required this.accentHex,
    required this.cases,
    required this.tags,
  });

  final String id;
  final int slot;
  final String title;
  final String category;
  final String description;
  final String path;
  final String entry;
  final String status;
  final String accentHex;
  final int? cases;
  final List<String> tags;

  bool get isAvailable => status.toLowerCase() == 'available';

  String get url => VaultConfig.subjectUrl(path, entry);

  String get slotLabel => slot.toString().padLeft(2, '0');

  factory SubjectShelf.fromJson(Map<String, dynamic> json) {
    final rawTags = json['tags'];
    final tagsList = rawTags is List
        ? rawTags.map((e) => e.toString()).toList(growable: false)
        : const <String>[];

    return SubjectShelf(
      id: (json['id'] ?? '').toString(),
      slot: (json['slot'] as num?)?.toInt() ?? 0,
      title: (json['title'] ?? '').toString(),
      category: (json['category'] ?? '').toString(),
      description: (json['description'] ?? '').toString(),
      path: (json['path'] ?? '').toString(),
      entry: (json['entry'] ?? 'index.html').toString(),
      status: (json['status'] ?? 'coming-soon').toString(),
      accentHex: (json['accent'] ?? '#C4A46A').toString(),
      cases: (json['cases'] as num?)?.toInt(),
      tags: tagsList,
    );
  }
}
